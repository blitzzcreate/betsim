-- Watch room: one live page per game. Friends' bets on it (never the stake), who is here, chat and quick reactions.
-- You see yourself and your accepted friends only; blocking ends a friendship, so it also ends this.
-- Tables are reachable only through the security-definer functions below; player ids never leave the database.
create table if not exists public.room_messages (
  id bigint generated always as identity primary key,
  match_id bigint not null references public.matches(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  kind text not null check (kind in ('msg','rx')),
  body text not null,
  play text,                              -- ESPN's id of the newest play the sender saw: where it sits in the feed
  at timestamptz not null default now());
create index if not exists room_messages_match on public.room_messages (match_id, id desc);
create index if not exists room_messages_player on public.room_messages (player_id, at desc);
create unique index if not exists room_messages_one_rx on public.room_messages (match_id, player_id, play) where kind = 'rx' and play is not null;
create table if not exists public.room_here (
  match_id bigint not null references public.matches(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  seen_at timestamptz not null default now(), primary key (match_id, player_id));
create index if not exists room_here_player on public.room_here (player_id);
create index if not exists parlay_legs_match_all on public.parlay_legs (match_id);
alter table public.room_messages enable row level security;
alter table public.room_here enable row level security;
revoke all on public.room_messages, public.room_here from anon, authenticated;

-- open from an hour before the start until 12 hours after it (longer while the game is still on)
create or replace function priv.room_open(p_match bigint) returns boolean language sql stable as
$$ select exists (select 1 from public.matches where id = p_match and source = 'odds_api' and commence_time <= now() + interval '1 hour'
     and (status = 'open' or commence_time > now() - interval '12 hours')) $$;

-- p_here: true while the room is on screen (asked every few seconds); false for the button on the game page
create or replace function public.get_watch_room(p_player uuid, p_match bigint, p_here boolean default false) returns json
language plpgsql security definer set search_path to 'public' as $$
declare op boolean := priv.room_open(p_match);
begin
  if not exists (select 1 from logins where player_id = p_player) then raise exception 'Set a username first'; end if;
  if p_here and op then insert into room_here values (p_match, p_player, now()) on conflict (match_id, player_id) do update set seen_at = now(); end if;
  return (with ppl as (select p_player as id union select priv.friends_of(p_player)),
    b as (
      select x.player_id, x.created_at, json_build_object('kind', 'single', 'id', x.id, 'status', x.status, 'legs', json_build_array(json_build_object(
               'outcome_id', x.outcome_id, 'match_id', x.match_id, 'market_key', x.market_key, 'sel_label', x.sel_label, 'sel_player', x.sel_player, 'sel_point', x.sel_point,
               'home', m.home, 'away', m.away, 'commence_time', m.commence_time))) as j
        from bets x join matches m on m.id = x.match_id
       where x.match_id = p_match and x.player_id in (select id from ppl) and x.outcome_id is not null and x.status <> 'cashed'
      union all
      select p.player_id, p.created_at, json_build_object('kind', 'parlay', 'id', p.id, 'status', p.status, 'legs',
             (select json_agg(json_build_object('outcome_id', l.outcome_id, 'match_id', l.match_id, 'market_key', l.market_key, 'sel_label', l.sel_label, 'sel_player', l.sel_player,
                'sel_point', l.sel_point, 'status', l.status, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time) order by m.commence_time, l.id)
                from parlay_legs l join matches m on m.id = l.match_id where l.parlay_id = p.id))
        from parlays p
       where p.id in (select parlay_id from parlay_legs where match_id = p_match) and p.player_id in (select id from ppl) and p.status <> 'cashed'),
    n as (select b.*, row_number() over (partition by player_id order by created_at desc) as k from b),
    msg as (select * from room_messages r where r.match_id = p_match and r.player_id in (select id from ppl) order by r.id desc limit 300)
    select json_build_object('open', op,
      'people', (select coalesce(json_agg(json_build_object('name', g.login_name, 'me', g.player_id = p_player,
                   'here', exists (select 1 from room_here h where h.match_id = p_match and h.player_id = g.player_id and h.seen_at > now() - interval '25 seconds'),
                   'bets', (select coalesce(json_agg(n.j order by n.created_at desc), '[]'::json) from n where n.player_id = g.player_id and n.k <= 12)) order by g.player_id <> p_player, g.login_name), '[]'::json)
                 from ppl join logins g on g.player_id = ppl.id
                where g.player_id = p_player or exists (select 1 from n where n.player_id = g.player_id) or exists (select 1 from msg where msg.player_id = g.player_id)
                   or exists (select 1 from room_here h where h.match_id = p_match and h.player_id = g.player_id and h.seen_at > now() - interval '25 seconds')),
      'msgs', (select coalesce(json_agg(json_build_object('id', msg.id, 'name', g.login_name, 'me', msg.player_id = p_player, 'kind', msg.kind, 'body', msg.body, 'play', msg.play, 'at', msg.at) order by msg.id), '[]'::json)
                 from msg join logins g on g.player_id = msg.player_id)));
end $$;

-- a message, or a quick reaction to a play (one per person per play: the same again takes it back, another replaces it)
create or replace function public.send_room_message(p_player uuid, p_match bigint, p_kind text, p_body text, p_play text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b text := trim(regexp_replace(coalesce(p_body,''), '\s+', ' ', 'g')); old room_messages;
begin
  if not exists (select 1 from logins where player_id = p_player) then raise exception 'Set a username first'; end if;
  if not priv.room_open(p_match) then raise exception 'This room is closed'; end if;
  if p_kind not in ('msg','rx') or p_kind is null then raise exception 'Bad message'; end if;
  if p_kind = 'rx' and b not in ('LET’S GO','NO WAY','SWEATING','OOF') then raise exception 'Bad reaction'; end if;
  if length(b) = 0 then raise exception 'Type a message first'; end if;
  if length(b) > 280 then raise exception 'Messages can be up to 280 characters'; end if;
  if p_play is not null and p_play !~ '^[A-Za-z0-9_.:-]{1,40}$' then raise exception 'Bad play'; end if;
  if (select count(*) from room_messages where player_id = p_player and at > now() - interval '1 minute') >= 20 then raise exception 'Slow down. Try again in a minute'; end if;
  if p_kind = 'rx' and p_play is not null then
    select * into old from room_messages where match_id = p_match and player_id = p_player and play = p_play and kind = 'rx';
    if found and old.body = b then delete from room_messages where id = old.id; return; end if;
    insert into room_messages (match_id, player_id, kind, body, play) values (p_match, p_player, 'rx', b, p_play)
      on conflict (match_id, player_id, play) where kind = 'rx' and play is not null do update set body = excluded.body, at = now();
    return;
  end if;
  insert into room_messages (match_id, player_id, kind, body, play) values (p_match, p_player, p_kind, b, p_play);
end $$;

create or replace function public.delete_room_message(p_player uuid, p_id bigint) returns void language sql security definer set search_path to 'public' as
$$ delete from room_messages where id = p_id and player_id = p_player $$;

revoke execute on function priv.room_open(bigint) from public, anon, authenticated;
grant execute on function public.get_watch_room(uuid,bigint,boolean), public.send_room_message(uuid,bigint,text,text,text), public.delete_room_message(uuid,bigint) to anon, authenticated;

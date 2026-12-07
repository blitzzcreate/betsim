-- Direct messages between friends: text, an optional shared bet, mute, block and report.
-- Tables are reachable only through the security-definer functions below. Players are always
-- addressed by username; player ids never leave the database.

create table if not exists public.direct_messages (
  id bigint generated always as identity primary key,
  a uuid not null references public.players(id) on delete cascade,   -- sender
  b uuid not null references public.players(id) on delete cascade,   -- recipient
  body text not null default '',
  bet jsonb,                                                          -- snapshot of a shared pick (never the stake)
  at timestamptz not null default now(),
  read_at timestamptz);
create index if not exists direct_messages_pair on public.direct_messages (least(a,b), greatest(a,b), id desc);
create index if not exists direct_messages_unread on public.direct_messages (b) where read_at is null;
create table if not exists public.dm_mutes (player_id uuid not null references public.players(id) on delete cascade, other uuid not null references public.players(id) on delete cascade, primary key (player_id, other));
create table if not exists public.player_blocks (player_id uuid not null references public.players(id) on delete cascade, blocked uuid not null references public.players(id) on delete cascade, at timestamptz not null default now(), primary key (player_id, blocked));
create table if not exists public.dm_reports (id bigint generated always as identity primary key, reporter uuid not null, reported uuid not null, reporter_name text, reported_name text, msgs jsonb not null, at timestamptz not null default now());
alter table public.direct_messages enable row level security;
alter table public.dm_mutes enable row level security;
alter table public.player_blocks enable row level security;
alter table public.dm_reports enable row level security;
revoke all on public.direct_messages, public.dm_mutes, public.player_blocks, public.dm_reports from anon, authenticated;

create or replace function priv.blocked(x uuid, y uuid) returns boolean language sql stable as
$$ select exists (select 1 from public.player_blocks where (player_id = x and blocked = y) or (player_id = y and blocked = x)) $$;

-- the friend a username points at; raises unless they are an accepted friend
create or replace function priv.dm_friend(p_player uuid, p_name text) returns uuid language plpgsql stable as $$
declare t uuid;
begin
  select player_id into t from public.logins where login_name = lower(trim(p_name));
  if t is null or t not in (select priv.friends_of(p_player)) then raise exception 'You can only message friends'; end if;
  return t;
end $$;

create or replace function public.get_inbox(p_player uuid) returns json language sql stable security definer set search_path to 'public' as $$
  select json_build_object(
    'unread', (select count(*) from direct_messages m where m.b = p_player and m.read_at is null and m.a in (select priv.friends_of(p_player))),
    'chats', coalesce((select json_agg(json_build_object('name', g.login_name, 'last', l.body, 'bet', l.bet is not null, 'at', l.at, 'me', l.a = p_player,
        'unread', (select count(*) from direct_messages u where u.a = f and u.b = p_player and u.read_at is null),
        'muted', exists (select 1 from dm_mutes mu where mu.player_id = p_player and mu.other = f)) order by l.at desc nulls last, g.login_name)
      from priv.friends_of(p_player) f join logins g on g.player_id = f
      left join lateral (select m.a, m.body, m.bet, m.at from direct_messages m where least(m.a,m.b) = least(f,p_player) and greatest(m.a,m.b) = greatest(f,p_player) order by m.id desc limit 1) l on true), '[]'::json),
    'blocked', coalesce((select json_agg(g.login_name order by g.login_name) from player_blocks k join logins g on g.player_id = k.blocked where k.player_id = p_player), '[]'::json)) $$;

create or replace function public.get_dm(p_player uuid, p_name text) returns json language plpgsql security definer set search_path to 'public' as $$
declare t uuid := priv.dm_friend(p_player, p_name);
begin
  update direct_messages set read_at = now() where a = t and b = p_player and read_at is null;
  return json_build_object('name', priv.uname(t), 'muted', exists (select 1 from dm_mutes where player_id = p_player and other = t),
    'msgs', (select coalesce(json_agg(json_build_object('id', x.id, 'me', x.a = p_player, 'body', x.body, 'bet', x.bet, 'at', x.at, 'seen', x.read_at is not null) order by x.id), '[]'::json)
      from (select * from direct_messages m where least(m.a,m.b) = least(t,p_player) and greatest(m.a,m.b) = greatest(t,p_player) order by m.id desc limit 100) x));
end $$;

create or replace function public.send_dm(p_player uuid, p_name text, p_body text, p_bet bigint default null) returns void language plpgsql security definer set search_path to 'public' as $$
declare t uuid := priv.dm_friend(p_player, p_name); b text := trim(regexp_replace(coalesce(p_body,''), '\s+', ' ', 'g')); j jsonb;
begin
  if p_bet is not null then
    select jsonb_build_object('outcome_id', x.outcome_id, 'match_id', x.match_id, 'market_key', x.market_key, 'sel_label', x.sel_label, 'sel_player', x.sel_player, 'sel_point', x.sel_point,
             'odds', x.odds, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time, 'source', m.source)
      into j from bets x join matches m on m.id = x.match_id where x.id = p_bet and x.player_id = p_player and x.outcome_id is not null;
    if j is null then raise exception 'That bet cannot be shared'; end if;
  end if;
  if length(b) = 0 and j is null then raise exception 'Type a message first'; end if;
  if length(b) > 500 then raise exception 'Messages can be up to 500 characters'; end if;
  if (select count(*) from direct_messages where a = p_player and at > now() - interval '1 minute') >= 15 then raise exception 'Slow down — try again in a minute'; end if;
  insert into direct_messages (a, b, body, bet) values (p_player, t, b, j);
  delete from direct_messages m where least(m.a,m.b) = least(t,p_player) and greatest(m.a,m.b) = greatest(t,p_player)
    and m.id not in (select id from direct_messages k where least(k.a,k.b) = least(t,p_player) and greatest(k.a,k.b) = greatest(t,p_player) order by id desc limit 500);
end $$;

create or replace function public.dm_mute(p_player uuid, p_name text, p_on boolean) returns void language plpgsql security definer set search_path to 'public' as $$
declare t uuid := priv.dm_friend(p_player, p_name);
begin
  if p_on then insert into dm_mutes values (p_player, t) on conflict do nothing; else delete from dm_mutes where player_id = p_player and other = t; end if;
end $$;

-- Block: ends the friendship, removes the conversation and stops new friend requests in both directions.
-- With p_report the last 10 messages are kept in dm_reports for review.
create or replace function public.block_player(p_player uuid, p_name text, p_report boolean default false) returns void language plpgsql security definer set search_path to 'public' as $$
declare t uuid;
begin
  select player_id into t from logins where login_name = lower(trim(p_name));
  if t is null or t = p_player then raise exception 'No player with that username'; end if;
  if not exists (select 1 from logins where player_id = p_player) then raise exception 'Set a username first'; end if;
  if p_report and (select count(*) from dm_reports where reporter = p_player and at > now() - interval '1 day') < 10 then
    insert into dm_reports (reporter, reported, reporter_name, reported_name, msgs)
    select p_player, t, priv.uname(p_player), priv.uname(t), coalesce(jsonb_agg(jsonb_build_object('from', priv.uname(x.a), 'body', x.body, 'bet', x.bet, 'at', x.at) order by x.id), '[]'::jsonb)
      from (select * from direct_messages m where least(m.a,m.b) = least(t,p_player) and greatest(m.a,m.b) = greatest(t,p_player) order by m.id desc limit 10) x;
  end if;
  insert into player_blocks (player_id, blocked) values (p_player, t) on conflict do nothing;
  delete from friendships where (a = p_player and b = t) or (a = t and b = p_player);
  delete from direct_messages m where least(m.a,m.b) = least(t,p_player) and greatest(m.a,m.b) = greatest(t,p_player);
  delete from dm_mutes where (player_id = p_player and other = t) or (player_id = t and other = p_player);
end $$;

create or replace function public.unblock_player(p_player uuid, p_name text) returns void language sql security definer set search_path to 'public' as
$$ delete from player_blocks where player_id = p_player and blocked = (select player_id from logins where login_name = lower(trim(p_name))) $$;

grant execute on function public.get_inbox(uuid), public.get_dm(uuid,text), public.send_dm(uuid,text,text,bigint), public.dm_mute(uuid,text,boolean), public.block_player(uuid,text,boolean), public.unblock_player(uuid,text) to anon, authenticated;
revoke execute on function priv.blocked(uuid,uuid), priv.dm_friend(uuid,text) from public, anon, authenticated;

-- Patches to two existing functions, applied in place so the rest of their bodies stay as deployed.
-- 1. friend_request: a block in either direction stops the request (same wording as an unknown name).
-- 2. due_notifications: a push for unread messages, under the existing "friends and duels" switch, skipped for muted friends.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.friend_request(uuid,text)'::regprocedure);
  if position('priv.blocked' in d) = 0 then
    execute replace(d, E'  if t = p_player then raise exception ''That is you''; end if;\n',
      E'  if t = p_player then raise exception ''That is you''; end if;\n  if priv.blocked(p_player, t) then raise exception ''No player with that username''; end if;\n');
  end if;
  d := pg_get_functiondef('public.due_notifications()'::regprocedure);
  if position('''dm''' in d) = 0 then
    execute replace(d, E'  -- social: duels\n',
      E'  -- social: unread messages from friends, one push per sender per batch\n'
      || E'  insert into _n select m.b, ''dm'', max(m.id)::text, ''social'', ''Message from '' || priv.uname(m.a),\n'
      || E'         case when count(*) > 1 then count(*)::text || '' new messages. '' else '''' end || left((array_agg(case when m.body = '''' then ''Shared a bet'' else m.body end order by m.id desc))[1], 120)\n'
      || E'    from direct_messages m where m.read_at is null and m.at > now() - interval ''3 hours''\n'
      || E'     and not exists (select 1 from dm_mutes mu where mu.player_id = m.b and mu.other = m.a)\n'
      || E'   group by m.b, m.a;\n'
      || E'  -- social: duels\n');
  end if;
end $$;

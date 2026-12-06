-- Bot roster, the Fade the Public bot with its crowd record, and public profiles.
-- Bots are real player accounts that bet $2 a game at the price on the board. Nothing is backfilled.
-- Player ids never leave the database: everything public goes by bot key or username.

-- ---------- roster ----------
create table if not exists priv.bots (
  key text primary key,
  player_id uuid not null unique references public.players(id),
  name text not null,
  rule text not null,
  started_at timestamptz not null default now(),
  sort int not null
);

do $$ declare v uuid; r record; begin
  if to_regclass('priv.bot') is not null and not exists (select 1 from priv.bots where key = 'coin') then
    execute 'insert into priv.bots (key, player_id, name, rule, started_at, sort) select ''coin'', player_id, ''Coin-Flip Bot'', ''Random side of every spread'', started_at, 1 from priv.bot';
  end if;
  for r in select * from (values
      ('coin','Coin-Flip Bot','Random side of every spread',1),
      ('fav','Favourites Bot','Always the favourite to win',2),
      ('dog','Underdogs Bot','Always the underdog to win',3),
      ('over','Overs Bot','Over on every total',4),
      ('home','Home Teams Bot','Home side of every spread',5),
      ('fade','Fade the Public Bot','Against the side most players took',6)) t(key, name, rule, sort) loop
    if not exists (select 1 from priv.bots b where b.key = r.key) then
      v := gen_random_uuid();
      insert into public.players (id, name, onboarded) values (v, r.name, true);
      insert into priv.bots (key, player_id, name, rule, sort) values (r.key, v, r.name, r.rule, r.sort);
    end if;
  end loop;
end $$;

create or replace function priv.bot_id() returns uuid
language sql stable security definer set search_path = public, priv as $$ select player_id from priv.bots where key = 'coin' $$;
drop table if exists priv.bot;

-- What the crowd did on each game the fade bot looked at (one row per game, written once, about an hour before kickoff).
create table if not exists priv.crowd (
  match_id bigint primary key references public.matches(id) on delete cascade,
  players int not null,
  pct numeric,
  crowd_label text,
  crowd_point numeric,
  crowd_price numeric,
  skipped boolean not null default false,
  at timestamptz not null default now()
);

create or replace function priv.bots_bet() returns int
language plpgsql security definer set search_path = public, priv as $$
declare r record; m record; c record; o bigint; n int := 0; total int;
begin
  for r in select * from priv.bots order by sort loop
    for m in select x.id, x.home from matches x
              where x.status = 'open' and x.commence_time > now()
                and x.commence_time <= now() + case when r.key = 'fade' then interval '61 minutes' else interval '24 hours' end
                and not exists (select 1 from bets t where t.player_id = r.player_id and t.match_id = x.id)
                and (r.key <> 'fade' or not exists (select 1 from priv.crowd k where k.match_id = x.id))
              order by x.commence_time loop
      o := null;
      if r.key in ('coin','home','fade') then
        if (select count(*) from outcomes where match_id = m.id and market_key = 'spreads' and active and result is null) <> 2 then continue; end if;
        if r.key = 'coin' then
          select id into o from outcomes where match_id = m.id and market_key = 'spreads' and active and result is null order by random() limit 1;
        elsif r.key = 'home' then
          select id into o from outcomes where match_id = m.id and market_key = 'spreads' and active and result is null and label = m.home;
        else
          -- real players (never bots) with an open spread bet or parlay leg on this game, counted once per side
          create temp table if not exists _picks (player_id uuid, label text) on commit drop;
          truncate _picks;
          insert into _picks
            select distinct t.player_id, t.sel_label from (
              select b.player_id, b.sel_label from bets b where b.match_id = m.id and b.market_key = 'spreads' and b.status = 'pending'
              union all
              select p.player_id, l.sel_label from parlay_legs l join parlays p on p.id = l.parlay_id where l.match_id = m.id and l.market_key = 'spreads' and p.status = 'pending') t
            where not exists (select 1 from priv.bots z where z.player_id = t.player_id);
          select count(distinct player_id) into total from _picks;
          select oc.id, oc.label, oc.point, oc.price, (select count(*) from _picks k where k.label = oc.label) as cnt into c
            from outcomes oc where oc.match_id = m.id and oc.market_key = 'spreads' and oc.active and oc.result is null
            order by 5 desc, oc.id limit 1;
          if total < 5 or c.cnt::numeric / total < 0.6 then
            insert into priv.crowd (match_id, players, pct, skipped) values (m.id, total, case when total > 0 then round(100.0 * c.cnt / total) end, true) on conflict do nothing;
            continue;
          end if;
          insert into priv.crowd (match_id, players, pct, crowd_label, crowd_point, crowd_price) values (m.id, total, round(100.0 * c.cnt / total), c.label, c.point, c.price) on conflict do nothing;
          select id into o from outcomes where match_id = m.id and market_key = 'spreads' and active and result is null and id <> c.id;
        end if;
      elsif r.key in ('fav','dog') then
        if (select count(*) from outcomes where match_id = m.id and market_key = 'h2h' and active and result is null) <> 2
           or (select count(distinct price) from outcomes where match_id = m.id and market_key = 'h2h' and active and result is null) <> 2 then continue; end if;
        select id into o from outcomes where match_id = m.id and market_key = 'h2h' and active and result is null
          order by case when r.key = 'fav' then price else -price end limit 1;
      elsif r.key = 'over' then
        if (select count(*) from outcomes where match_id = m.id and market_key = 'totals' and active and result is null) <> 2 then continue; end if;
        select id into o from outcomes where match_id = m.id and market_key = 'totals' and active and result is null and label = 'Over';
      end if;
      if o is null then continue; end if;
      begin
        perform place_outcome_bet(r.player_id, o, 2);
        n := n + 1;
      exception when others then null; -- line moved or balance too low: skip this game
      end;
    end loop;
  end loop;
  return n;
end $$;
drop function if exists priv.bot_bet();
revoke all on function priv.bot_id() from public, anon, authenticated;
revoke all on function priv.bots_bet() from public, anon, authenticated;

select cron.unschedule('bot-bet-hourly') where exists (select 1 from cron.job where jobname = 'bot-bet-hourly');
select cron.schedule('bot-bet-hourly', '7 * * * *', 'select priv.bots_bet()');

-- every bot, light: record and the settled results needed to draw a line
create or replace function public.get_bots() returns json
language sql stable security definer set search_path = public, priv as $$
  select coalesce(json_agg(json_build_object('key', b.key, 'name', b.name, 'rule', b.rule, 'start', p.starting_balance, 'since', b.started_at,
      'w', (select count(*) from bets t where t.player_id = b.player_id and t.status = 'won'),
      'l', (select count(*) from bets t where t.player_id = b.player_id and t.status = 'lost'),
      'open', (select count(*) from bets t where t.player_id = b.player_id and t.status = 'pending'),
      'pts', coalesce((select json_agg(json_build_array((extract(epoch from t.settled_at) * 1000)::bigint, t.payout - t.stake) order by t.settled_at, t.id)
                         from bets t where t.player_id = b.player_id and t.status in ('won','lost','void') and t.settled_at is not null), '[]'::json)) order by b.sort), '[]'::json)
  from priv.bots b join players p on p.id = b.player_id
$$;

-- one bot with its bets
drop function if exists public.get_bot();
create or replace function public.get_bot(p_key text default 'coin') returns json
language sql stable security definer set search_path = public, priv as $$
  select json_build_object('key', t.key, 'name', t.name, 'rule', t.rule, 'balance', p.balance, 'start', p.starting_balance, 'since', t.started_at,
    'bets', coalesce((select json_agg(json_build_object('match_id', b.match_id, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time,
        'market_key', b.market_key, 'sel_label', b.sel_label, 'sel_point', b.sel_point, 'odds', b.odds, 'stake', b.stake,
        'status', b.status, 'payout', b.payout, 'settled_at', b.settled_at) order by b.created_at, b.id)
      from bets b join matches m on m.id = b.match_id where b.player_id = p.id), '[]'::json))
  from priv.bots t join players p on p.id = t.player_id where t.key = coalesce(p_key, 'coin')
$$;

-- the crowd's side and the fade bot's bet on every game it played; the crowd's result is the opposite of the bot's
create or replace function public.get_crowd() returns json
language sql stable security definer set search_path = public, priv as $$
  select json_build_object('skipped', (select count(*) from priv.crowd where skipped),
    'games', coalesce((select json_agg(json_build_object('home', m.home, 'away', m.away, 'commence_time', m.commence_time, 'players', c.players, 'pct', c.pct,
        'crowd_label', c.crowd_label, 'crowd_point', c.crowd_point, 'crowd_odds', c.crowd_price,
        'fade_label', b.sel_label, 'fade_point', b.sel_point, 'fade_odds', b.odds, 'status', b.status, 'settled_at', b.settled_at) order by m.commence_time, m.id)
      from priv.crowd c join matches m on m.id = c.match_id
      join bets b on b.match_id = c.match_id and b.player_id = (select player_id from priv.bots where key = 'fade')
      where not c.skipped), '[]'::json))
$$;
grant execute on function public.get_bots(), public.get_bot(text), public.get_crowd() to anon, authenticated;

-- bots never count towards "popular picks"
create or replace function public.get_popular() returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(q order by q.players desc, q.id), '[]'::json) from (
    select o.id, o.match_id, o.market_key, o.label, o.player, o.point, o.price, m.home, m.away, m.commence_time, count(distinct t.player_id) as players
      from (select player_id, outcome_id from bets where status = 'pending' and outcome_id is not null
            union all select p.player_id, l.outcome_id from parlay_legs l join parlays p on p.id = l.parlay_id where p.status = 'pending') t
      join outcomes o on o.id = t.outcome_id and o.active join matches m on m.id = o.match_id and m.status = 'open' and m.commence_time > now()
     where not exists (select 1 from priv.bots z where z.player_id = t.player_id)
     group by o.id, m.id order by count(distinct t.player_id) desc, o.id limit 12) q $$;

-- ---------- public profiles ----------
create table if not exists public.profile_prefs (
  player_id uuid primary key references public.players(id) on delete cascade,
  is_public boolean not null default false,
  show_record boolean not null default true,
  show_graph boolean not null default true,
  show_picks boolean not null default true,
  show_stakes boolean not null default false,
  show_friends boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.profile_prefs enable row level security;

create or replace function public.get_profile_prefs(p_player uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('name', g.login_name, 'is_public', coalesce(f.is_public, false), 'show_record', coalesce(f.show_record, true), 'show_graph', coalesce(f.show_graph, true),
    'show_picks', coalesce(f.show_picks, true), 'show_stakes', coalesce(f.show_stakes, false), 'show_friends', coalesce(f.show_friends, false))
  from players p left join logins g on g.player_id = p.id left join profile_prefs f on f.player_id = p.id where p.id = p_player
$$;

create or replace function public.set_profile_prefs(p_player uuid, p_public boolean, p_record boolean, p_graph boolean, p_picks boolean, p_stakes boolean, p_friends boolean) returns json
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from logins where player_id = p_player) then raise exception 'Set up a username first'; end if;
  insert into profile_prefs (player_id, is_public, show_record, show_graph, show_picks, show_stakes, show_friends)
    values (p_player, coalesce(p_public, false), coalesce(p_record, true), coalesce(p_graph, true), coalesce(p_picks, true), coalesce(p_stakes, false), coalesce(p_friends, false))
    on conflict (player_id) do update set is_public = excluded.is_public, show_record = excluded.show_record, show_graph = excluded.show_graph,
      show_picks = excluded.show_picks, show_stakes = excluded.show_stakes, show_friends = excluded.show_friends, updated_at = now();
  return get_profile_prefs(p_player);
end $$;

-- A player's public page by username. Returns only what they switched on; the owner always sees their own page.
-- Picks appear only after kickoff. Money is shown as a percentage of the starting bankroll unless stakes are switched on.
create or replace function public.get_profile(p_player uuid, p_name text) returns json
language plpgsql stable security definer set search_path = public, priv as $$
declare t uuid; nm text; f profile_prefs; own boolean; pub boolean; s_rec boolean; s_graph boolean; s_picks boolean; s_stakes boolean; s_friends boolean;
  pl players; w int; l int; profit numeric; streak int; badges text[] := '{}'; bot_ret numeric; bot_n int; out jsonb;
begin
  select g.player_id, g.login_name into t, nm from logins g where lower(g.login_name) = lower(trim(both from replace(coalesce(p_name, ''), '@', '')));
  if t is null then return null; end if;
  own := t = p_player;
  select * into f from profile_prefs where player_id = t;
  pub := coalesce(f.is_public, false); s_rec := coalesce(f.show_record, true); s_graph := coalesce(f.show_graph, true);
  s_picks := coalesce(f.show_picks, true); s_stakes := coalesce(f.show_stakes, false); s_friends := coalesce(f.show_friends, false);
  if not pub and not coalesce(own, false) then return json_build_object('name', nm, 'private', true); end if;
  own := coalesce(own, false);
  select * into pl from players where id = t;
  select count(*) filter (where r.status = 'won'), count(*) filter (where r.status = 'lost'), coalesce(sum(r.payout - r.stake), 0) into w, l, profit from priv.results() r where r.player_id = t;
  out := jsonb_build_object('name', nm, 'own', own, 'public', pub, 'since', pl.created_at, 'n', w + l,
    'shows', jsonb_build_object('record', s_rec, 'graph', s_graph, 'picks', s_picks, 'stakes', s_stakes, 'friends', s_friends));

  -- badges
  select coalesce(max(c), 0) into streak from (
    select count(*) c from (select r.status, row_number() over (order by r.settled_at) - row_number() over (partition by r.status order by r.settled_at) g
                              from priv.results() r where r.player_id = t) q where q.status = 'won' group by q.g) z;
  if streak >= 5 then badges := badges || 'streak5'; end if;
  if exists (select 1 from parlays where player_id = t and status = 'won') then badges := badges || 'parlay'; end if;
  if w + l >= 25 then badges := badges || 'bets25'; end if;
  select count(*), coalesce(sum(b.payout - b.stake), 0) / nullif(max(bp.starting_balance), 0) into bot_n, bot_ret
    from bets b join players bp on bp.id = b.player_id where b.player_id = priv.bot_id() and b.status in ('won','lost');
  if w + l >= 10 and bot_n >= 10 and pl.starting_balance > 0 and profit / pl.starting_balance > bot_ret then badges := badges || 'beatbot'; end if;
  if s_rec then
    out := out || jsonb_build_object('w', w, 'l', l, 'ret', case when pl.starting_balance > 0 then round(100 * profit / pl.starting_balance, 1) end, 'badges', to_jsonb(badges),
      'fav', (select k from (select b.market_key k, count(*) c from bets b where b.player_id = t and b.status in ('won','lost') group by 1
                             union all select 'parlay', count(*) from parlays where player_id = t and status in ('won','lost') having count(*) > 0) q order by c desc limit 1));
  end if;
  if s_graph and pl.starting_balance > 0 then
    out := out || jsonb_build_object('graph', coalesce((select jsonb_agg(round(100 * (pl.starting_balance + q.cum) / pl.starting_balance, 1) order by q.rn)
      from (select row_number() over (order by r.settled_at) rn, sum(r.payout - r.stake) over (order by r.settled_at rows unbounded preceding) cum from priv.results() r where r.player_id = t) q), '[]'::jsonb));
  end if;
  if s_picks then
    out := out || jsonb_build_object('picks', coalesce((select jsonb_agg(to_jsonb(q) - 'ct' order by q.ct desc) from (
      select b.market_key, b.sel_label, b.sel_player, b.sel_point, b.odds, b.status, m.home, m.away, m.commence_time,
             case when s_stakes then b.stake end as stake, case when s_stakes then b.payout end as payout, m.commence_time as ct
        from bets b join matches m on m.id = b.match_id where b.player_id = t and m.commence_time <= now() order by m.commence_time desc, b.id desc limit 8) q), '[]'::jsonb));
    if not own and p_player is not null then
      out := out || jsonb_build_object('both', coalesce((select jsonb_agg(to_jsonb(q) - 'ct' order by q.ct desc) from (
        select m.home, m.away, m.commence_time, m.commence_time as ct,
               a.market_key t_market, a.sel_label t_label, a.sel_player t_player, a.sel_point t_point, a.status t_status,
               v.market_key m_market, v.sel_label m_label, v.sel_player m_player, v.sel_point m_point, v.status m_status
          from (select distinct on (match_id) * from bets where player_id = t order by match_id, stake desc, id) a
          join (select distinct on (match_id) * from bets where player_id = p_player order by match_id, stake desc, id) v on v.match_id = a.match_id
          join matches m on m.id = a.match_id where m.commence_time <= now() order by m.commence_time desc limit 5) q), '[]'::jsonb));
    end if;
  end if;
  if s_friends then
    out := out || jsonb_build_object('friends', coalesce((select jsonb_agg(g.login_name order by g.login_name) from logins g where g.player_id in (select priv.friends_of(t))), '[]'::jsonb));
  end if;
  return out::json;
end $$;
grant execute on function public.get_profile_prefs(uuid), public.set_profile_prefs(uuid, boolean, boolean, boolean, boolean, boolean, boolean), public.get_profile(uuid, text) to anon, authenticated;

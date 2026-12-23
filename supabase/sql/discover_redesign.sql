-- Discover as one page (migration discover_redesign): where everyone's starting money is now, your spot, the race, weekly awards,
-- big moments, the title belt, and line moves without flicker. The app reads it all with get_discover(); cards open from the same data.
-- What others can see follows their profile: a private profile shows only its place and return (as on the leaderboard); picks need
-- "show picks", graphs "show graph", and a stake or average bet only ever shows when the player shares stakes. Friends see picks and graphs.

-- everyone with a username who has a settled bet, ranked by return on starting bankroll at a moment
create or replace function priv.board_at(p_at timestamptz) returns table(player_id uuid, ret numeric, pos int) language sql stable set search_path to 'public' as $$
  select q.player_id, q.ret, (row_number() over (order by q.ret desc, q.nm))::int from (
    select g.player_id, g.login_name nm, sum(r.payout - r.stake) / coalesce(nullif(p.starting_balance, 0), 100) * 100 ret
      from logins g join players p on p.id = g.player_id join priv.results() r on r.player_id = g.player_id and r.settled_at < p_at
     group by g.player_id, g.login_name, p.starting_balance) q $$;

-- settled bets and parlays with what they were on; cashed marks a cash out
create or replace function priv.settled_picks(p_from timestamptz, p_to timestamptz) returns table(kind text, id bigint, player_id uuid, at timestamptz, stake numeric, odds numeric, payout numeric, status text, n int, sel jsonb)
language sql stable set search_path to 'public' as $$
  select 'single', b.id, b.player_id, coalesce(b.settled_at, b.created_at), b.stake, b.odds, b.payout, b.status, 1,
         jsonb_build_object('market_key', b.market_key, 'sel_label', coalesce(b.sel_label, b.pick), 'sel_player', b.sel_player, 'sel_point', b.sel_point, 'home', m.home, 'away', m.away)
    from bets b join matches m on m.id = b.match_id join logins g on g.player_id = b.player_id
   where b.status in ('won', 'lost', 'cashed') and coalesce(b.settled_at, b.created_at) >= p_from and coalesce(b.settled_at, b.created_at) < p_to
  union all
  select 'parlay', p.id, p.player_id, coalesce(p.settled_at, p.created_at), p.stake, p.odds, p.payout, p.status, l.n, l.sel
    from parlays p join logins g on g.player_id = p.player_id
    cross join lateral (select count(*)::int n, jsonb_build_object('teams', (array_agg(coalesce(x.sel_player, x.sel_label) order by x.id))[1:3]) sel from parlay_legs x where x.parlay_id = p.id) l
   where p.status in ('won', 'lost', 'cashed') and coalesce(p.settled_at, p.created_at) >= p_from and coalesce(p.settled_at, p.created_at) < p_to $$;

-- ---------- the title belt ----------
-- Whoever has the best all-time return holds it; a tie keeps it where it is. belt_due() runs every 5 minutes from "notify".
create table if not exists public.belt_reigns (id bigint generated always as identity primary key, player_id uuid not null references public.players(id) on delete cascade,
  since timestamptz not null default now(), until timestamptz, ret numeric not null, prev uuid references public.players(id) on delete set null, alerted boolean not null default false);
create index if not exists belt_reigns_player on public.belt_reigns (player_id);
create index if not exists belt_reigns_prev on public.belt_reigns (prev);
create unique index if not exists belt_reigns_now on public.belt_reigns ((true)) where until is null;
alter table public.belt_reigns enable row level security;
revoke all on public.belt_reigns from public, anon, authenticated;
grant all on public.belt_reigns to service_role;

create or replace function priv.belt_pass(p_at timestamptz, p_quiet boolean) returns bigint language plpgsql security definer set search_path to 'public' as $$
declare top record; cur belt_reigns; mine numeric; nid bigint;
begin
  select * into top from priv.board_at(p_at) where pos = 1; if not found then return null; end if;
  select * into cur from belt_reigns where until is null for update;
  if cur.id is not null then
    if cur.player_id = top.player_id then return null; end if;
    select b.ret into mine from priv.board_at(p_at) b where b.player_id = cur.player_id;
    if mine is not null and round(mine, 1) >= round(top.ret, 1) then return null; end if;
    update belt_reigns set until = p_at where id = cur.id;
  end if;
  insert into belt_reigns (player_id, since, ret, prev, alerted) values (top.player_id, p_at, round(top.ret, 1), cur.player_id, p_quiet) returning id into nid;
  return nid;
end $$;

-- a new holder to tell people about, with the devices to tell; at most one alert in 6 hours, however often it changes hands
create or replace function public.belt_due() returns json language plpgsql security definer set search_path to 'public' as $$
declare r belt_reigns;
begin
  perform priv.belt_pass(now(), false);
  select * into r from belt_reigns where until is null and not alerted;
  if not found then return null; end if;
  if exists (select 1 from belt_reigns b where b.id <> r.id and b.alerted and b.since > now() - interval '6 hours') then update belt_reigns set alerted = true where id = r.id; return null; end if;
  update belt_reigns set alerted = true where id = r.id;
  return json_build_object('player_id', r.player_id, 'name', (select login_name from logins where player_id = r.player_id), 'ret', r.ret, 'prev', (select login_name from logins where player_id = r.prev), 'prev_id', r.prev,
    'subs', (select coalesce(json_agg(json_build_object('player_id', s.player_id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::json) from push_subs s join logins g on g.player_id = s.player_id where coalesce((s.live->>'belt')::boolean, true)));
end $$;
revoke all on function public.belt_due() from public, anon, authenticated;
grant execute on function public.belt_due() to service_role;

-- the holders so far, from each day's closing standings (US Eastern)
do $$ declare d date;
begin
  if exists (select 1 from belt_reigns) then return; end if;
  for d in select distinct (r.settled_at at time zone 'America/New_York')::date from priv.results() r join logins g on g.player_id = r.player_id order by 1 loop
    perform priv.belt_pass(least(((d + 1)::timestamp at time zone 'America/New_York') - interval '1 second', now()), true);
  end loop;
end $$;

-- ---------- everything the page shows ----------
-- what a viewer may see of each player: me, friend, picks, stakes, graph
create or replace function priv.sees(p_viewer uuid) returns table(player_id uuid, nm text, me boolean, fr boolean, det boolean, stk boolean, gr boolean) language sql stable set search_path to 'public' as $$
  select g.player_id, g.login_name, q.me, q.fr, q.me or ((q.fr or coalesce(f.is_public, true)) and coalesce(f.show_picks, true)),
         q.me or ((q.fr or coalesce(f.is_public, true)) and coalesce(f.show_picks, true) and coalesce(f.show_stakes, false)), q.me or ((q.fr or coalesce(f.is_public, true)) and coalesce(f.show_graph, true))
    from logins g left join profile_prefs f on f.player_id = g.player_id
    cross join lateral (select coalesce(g.player_id = p_viewer, false) me, p_viewer is not null and g.player_id in (select priv.friends_of(p_viewer)) fr) q $$;

create or replace function public.get_discover(p_player uuid) returns json language sql stable security definer set search_path to 'public' as $$
  with v as (select * from priv.sees(p_player)),
  wk as (select priv.week_start(now()) w1, priv.week_start(priv.week_start(now()) - interval '1 day') w0),
  now_ as (select * from priv.board_at('infinity')), was as (select * from priv.board_at(now() - interval '7 days')),
  me as (select pos from now_ where player_id = p_player),
  -- the top ten, you and the players on either side of you
  shown as (select n.*, v.nm, v.me, v.fr, v.det, v.stk, v.gr, w.pos was, coalesce(nullif(p.starting_balance, 0), 100) st from now_ n join v on v.player_id = n.player_id join players p on p.id = n.player_id
              left join was w on w.player_id = n.player_id where n.pos <= 10 or abs(n.pos - (select pos from me)) <= 1),
  res as (select r.*, (r.settled_at at time zone 'America/New_York')::date d from priv.results() r where r.player_id in (select player_id from shown)),
  days as (select x.player_id, json_agg(json_build_array(x.d, round(x.cum / s.st * 100, 1)) order by x.d) s from (
             select player_id, d, sum(sum(payout - stake)) over (partition by player_id order by d) cum from res group by player_id, d) x join shown s on s.player_id = x.player_id where s.gr group by x.player_id),
  tot as (select player_id, count(*) filter (where status = 'won') w, count(*) filter (where status = 'lost') l, sum(payout - stake) profit, max(payout - stake) best, avg(stake) av from res group by player_id),
  pk as (select * from priv.settled_picks('-infinity', 'infinity')),
  long as (select distinct on (player_id) player_id, odds from pk where status = 'won' order by player_id, odds desc),
  lw as (select k.*, v.nm, v.me, v.fr, v.stk from pk k join v on v.player_id = k.player_id and v.det, wk where k.at >= wk.w0 and k.at < wk.w1),
  climb as (select v.nm, v.me, a.pos p0, b.pos p1 from wk cross join lateral priv.board_at(wk.w0) a join lateral priv.board_at(wk.w1) b on b.player_id = a.player_id join v on v.player_id = a.player_id where b.pos < a.pos order by a.pos - b.pos desc, b.pos limit 1),
  rec as (select v.nm, v.me, r.w, r.l from wk cross join lateral (select player_id, count(*) filter (where status = 'won') w, count(*) filter (where status = 'lost') l from priv.results() z where z.settled_at >= wk.w0 and z.settled_at < wk.w1 group by player_id) r
            join v on v.player_id = r.player_id where r.w + r.l >= 3 and r.w > r.l order by r.w - r.l desc, r.w desc, v.nm limit 1),
  aw as (
    select 1 o, json_build_object('k', 'win', 'name', nm, 'me', me, 'amount', payout - stake, 'n', n, 'sel', sel) j from (select * from lw where status = 'won' order by payout - stake desc limit 1) a
    union all select 2, json_build_object('k', 'long', 'name', nm, 'me', me, 'odds', odds, 'n', n, 'sel', sel) from (select * from lw where status = 'won' and odds >= 2 order by odds desc limit 1) a
    union all select 3, json_build_object('k', 'record', 'name', nm, 'me', me, 'w', w, 'l', l) from rec
    union all select 4, json_build_object('k', 'bold', 'name', nm, 'me', me, 'odds', odds, 'n', n, 'sel', sel) from (select * from lw where status = 'lost' and odds >= 6 order by odds desc limit 1) a
    union all select 5, json_build_object('k', 'climb', 'name', nm, 'me', me, 'from', p0, 'to', p1) from climb),
  -- wins at +150 or longer or worth a fifth of the starting bankroll, and misses at +900 or longer, from the last week
  mo as (select k.*, v.nm, v.me, v.fr, v.stk from pk k join v on v.player_id = k.player_id and v.det join players p on p.id = k.player_id
          where k.at > now() - interval '7 days' and ((k.status = 'won' and (k.odds >= 2.5 or k.payout - k.stake >= coalesce(nullif(p.starting_balance, 0), 100) * 0.2)) or (k.status = 'lost' and k.odds >= 10))
          order by k.at desc limit 12),
  op as (select b.id, b.outcome_id, b.created_at, v.nm, v.me from bets b join v on v.player_id = b.player_id and (v.me or v.fr) and v.det join outcomes o on o.id = b.outcome_id and o.active
           join matches m on m.id = b.match_id and m.status = 'open' and (m.commence_time > now() or m.source = 'futures')
          where b.status = 'pending' and b.created_at > now() - interval '7 days' order by v.me, b.created_at desc limit 1)
  select json_build_object('total', (select count(*) from now_),
    'rows', (select coalesce(json_agg(json_build_object('name', s.nm, 'me', s.me, 'fr', s.fr, 'pos', s.pos, 'ret', round(s.ret, 1), 'start', s.st, 'now', round(s.st + t.profit, 2), 'w', t.w, 'l', t.l,
               'up', case when s.was is not null then s.was - s.pos end, 'days', d.s, 'best', case when s.det then round(t.best, 2) end, 'long', case when s.det then g.odds end, 'avg', case when s.stk then round(t.av, 2) end) order by s.pos), '[]'::json)
               from shown s join tot t on t.player_id = s.player_id left join days d on d.player_id = s.player_id left join long g on g.player_id = s.player_id),
    'belt', (select json_build_object('id', b.id, 'name', h.login_name, 'me', coalesce(h.player_id = p_player, false), 'fr', coalesce(h.player_id in (select priv.friends_of(p_player)), false), 'since', b.since, 'ret', b.ret, 'prev', pv.login_name, 'prevMe', coalesce(b.prev = p_player, false))
               from belt_reigns b join logins h on h.player_id = b.player_id left join logins pv on pv.player_id = b.prev where b.until is null),
    'week', (select json_build_object('from', w0, 'to', w1 - interval '1 second') from wk),
    'awards', (select coalesce(json_agg(j order by o), '[]'::json) from aw),
    'moments', (select coalesce(json_agg(json_build_object('kind', kind, 'id', id, 'name', nm, 'me', me, 'fr', fr, 'at', at, 'won', status = 'won', 'odds', odds, 'n', n, 'sel', sel, 'stake', case when stk then stake end,
                  'oof', exists (select 1 from bet_reactions r where r.kind = mo.kind and r.bet_id = mo.id and r.player_id = p_player and r.emoji = '😬')) order by at desc), '[]'::json) from mo),
    'open', (select json_build_object('name', op.nm, 'me', op.me, 'at', op.created_at, 'pick', json_build_object('id', o.id, 'match_id', o.match_id, 'market_key', o.market_key, 'label', o.label, 'player', o.player, 'point', o.point, 'price', o.price, 'active', o.active,
               'home', m.home, 'away', m.away, 'commence_time', m.commence_time)) from op join outcomes o on o.id = op.outcome_id join matches m on m.id = o.match_id)) $$;
revoke all on function public.get_discover(uuid) from public;
grant execute on function public.get_discover(uuid) to anon, authenticated, service_role;

-- ---------- line moves ----------
-- A line that keeps going back and forth between two numbers hasn't moved: it is left out when it has come back to today's number
-- twice or more in the last 30 hours.
do $$
declare d text := pg_get_functiondef('public.get_movers()'::regprocedure); a text := 'x.tat > now() - interval ''24 hours''';
begin
  if position('flicker' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'anchor missing'; end if;
  execute replace(d, a, a || '
     and (x.fp is not distinct from x.tp or (select count(*) from (select h.point, lag(h.point) over (order by h.at, h.id) lp from line_history h -- flicker
            where h.match_id = x.match_id and h.market_key = x.market_key and h.label = x.label and h.at > now() - interval ''30 hours'') z where z.point = x.tp and z.lp is distinct from z.point) < 3)');
end $$;

-- save_push_sub() also keeps the "belt" alert setting (migration belt_alert_pref): live.belt, on unless switched off

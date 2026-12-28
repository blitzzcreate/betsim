-- Strategy Lab: a player's saved betting rules, each replayed over past games at the prices that were on the board.
--   Nothing is made up. A game counts only when line_history holds a price for both sides at the moment the rule bets; otherwise it is
--   skipped and counted as skipped. A push or a tied game is a refund. Nothing here places a bet or touches a balance.
--   line_history has a row each time a price changed, so the price at a moment is the newest row before it. It doesn't note when a
--   price was taken off the board, so the last one seen is used.
-- The table is reachable only through the functions below. Safe to run again.
create table if not exists public.strategies (
  id bigint generated always as identity primary key,
  player_id uuid not null references public.players(id) on delete cascade,
  name text not null,
  rule jsonb not null,                    -- as priv.lab_rule() returns it
  summary jsonb,                          -- the last replay: record, staked, profit and a short trend line
  ran_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());
create index if not exists strategies_player on public.strategies (player_id, id desc);
alter table public.strategies enable row level security;
revoke all on public.strategies from anon, authenticated;

-- Which markets of a sport can be graded from the result `matches` keeps. A final score settles a spread or total only where the line
-- counts what the score counts, so a sport not named here is winner bets only until someone has checked it (cricket's totals aren't).
create or replace function priv.lab_market(p_sport text, p_market text) returns boolean language sql immutable as
$$ select p_market = 'h2h' or p_sport ~ '^(americanfootball|basketball|icehockey|baseball)_' or p_sport = 'soccer' $$;

-- What happened in a finished game: scores by period, and every priced player's numbers (supabase/functions/lab writes it, from ESPN's box
-- score through the same functions that settle bets). facts is null while ESPN has no final box score. Not reachable from the page.
create table if not exists public.lab_facts (match_id bigint primary key references public.matches(id) on delete cascade, at timestamptz not null default now(), tries int not null default 0, facts jsonb);
alter table public.lab_facts enable row level security;
revoke all on public.lab_facts from anon, authenticated;
grant all on public.lab_facts to service_role;

-- The next games to write down, with the player markets the books priced in each. A game handed out isn't handed out again for 10 minutes,
-- and one with no box score is tried 6 times, 3 hours apart.
create or replace function public.lab_todo(p_limit int default 6) returns table (id bigint, sport_key text, home text, away text, home_score int, away_score int, espn_id text, wants jsonb)
language plpgsql security definer set search_path to 'public' as $$
begin
  perform pg_advisory_xact_lock(hashtext('lab_todo')); -- two calls at once take turns, so they don't pick the same games
  return query with pick as (
      select m.id mid from matches m left join lab_facts f on f.match_id = m.id
       where m.source = 'odds_api' and m.status = 'settled' and m.espn_id is not null and m.home_score is not null and m.away_score is not null
         and m.sport_key ~ '^(americanfootball_(nfl|ncaaf)|basketball_(nba|ncaab)|icehockey_nhl|baseball_mlb)$' and m.commence_time > now() - interval '400 days' and m.commence_time < now() - interval '2 hours'
         and (f.match_id is null or f.facts is null and f.tries < 6 and f.at < now() - case when f.tries = 1 then interval '10 minutes' else interval '3 hours' end)
       order by m.commence_time desc limit least(greatest(p_limit, 1), 20)),
    mine as (insert into lab_facts as f (match_id, tries) select mid, 1 from pick on conflict (match_id) do update set tries = f.tries + 1, at = now() where f.facts is null returning f.match_id)
    select m.id, m.sport_key, m.home, m.away, m.home_score, m.away_score, m.espn_id,
           (select jsonb_object_agg(k, w) from (select regexp_replace(o.market_key, '_alternate$', '') k, jsonb_agg(distinct o.player) w from outcomes o
              where o.match_id = m.id and o.market_key ~ '^(player|batter|pitcher)_' and o.player is not null group by 1) q)
      from mine join matches m on m.id = mine.match_id;
end $$;

-- How a stored market is bet: side (a team), ou (over or under a number), yn (yes or no), or null when the lab can't replay it
create or replace function priv.lab_kind(p_stat text) returns text language sql immutable as $$
  select case when b in ('spreads','h2h','h2h_3_way','first_team_to_score','last_team_to_score') then 'side'
              when b in ('overtime','odd_even','btts') or b ~ '^player_(anytime_td|1st_td|last_td|double_double|triple_double|first_basket|goal_scorer_anytime)$' then 'yn'
              when b in ('totals','team_totals','total_tds','longest_td_yds','total_td_yds') or b ~ '^(player|batter|pitcher)_[a-z_]+$' then 'ou' end
    from (select regexp_replace(p_stat, '_(q[1-4]|h[12]|p[1-3]|1st_[1-9]_innings)$', '') b) x $$;

-- two numbers, low then high, either one can be missing
create or replace function priv.lab_range(p jsonb, p_min numeric, p_max numeric, p_what text) returns jsonb language plpgsql immutable as $$
declare a numeric; b numeric;
begin
  if p is null or p = 'null'::jsonb then return null; end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) <> 2 or jsonb_typeof(p->0) not in ('number','null') or jsonb_typeof(p->1) not in ('number','null') then raise exception 'Bad % range', p_what; end if;
  a := (p->>0)::numeric; b := (p->>1)::numeric;
  if a is null and b is null then return null; end if;
  if a < p_min or a > p_max or b < p_min or b > p_max then raise exception 'That % is out of range', p_what; end if;
  if a > b then raise exception 'The % range is the wrong way round', p_what; end if;
  return jsonb_build_array(a, b);
end $$;

-- Checks a rule and returns it with only the fields a replay reads.
--   sport   a sport_key, or all
--   market  spreads, h2h (the winner) or totals: the full game, at any hour before it. Or prop: any other market the books priced, named by
--           stat (player_points, team_totals_h1, spreads_q1, overtime...), always at the last price before the start
--   players  prop: who, spelled as the books do (none: everybody). at: the exact number to bet at (none: the main line)
--   pick    totals: over or under. prop: over, under, yes, no (odd is yes, even is no) or draw
--   role    fav or dog;  venue  home or away;  crowd  with or fade (spreads only). Every one given has to fit the side bet on.
--   team, opp  the team bet on and the team it plays, by the name in matches (for a total: teams in the game). opp alone bets against it
--   line    [min, max]: the size of the spread, or the total
--   price   [min, max] decimal odds
--   move    {dir, by}: how far the line had moved by the time of the bet. dir: up or down for a total, else for (towards the side
--           bet on) or against. by: points, or for a winner bet percentage points of the chance the price implies
--   rest    [min, max] days off before the game
--   days    days of the week, 0 Sunday to 6 Saturday; time [from, to) hour of the start (both US Eastern)
--   gt      [min, max] the game's total before the start, for a bet that isn't on it;  after  w or l: the team's game before this one
--   absent  {name, key}: only games of his team that he didn't play in
--   stake   {kind: flat, amount: dollars} or {kind: pct, amount: % of the bankroll}
--   hours   how long before the start it bets; 0 is the last price before the start
--   from, to  first and last day of games (US Eastern)
create or replace function priv.lab_rule(p jsonb) returns jsonb language plpgsql immutable as $$
declare sport text; market text; pick text; role text; venue text; crowd text; tm text; op text; ln jsonb; price jsonb; mv jsonb; rest jsonb; st jsonb; hrs numeric; d1 date; d2 date;
  stat text; kind text; who jsonb; ex numeric; wd jsonb; tod jsonb; gt jsonb; aft text; ab jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 2000 then raise exception 'Bad rule'; end if;
  sport := p->>'sport'; market := p->>'market'; pick := p->>'pick'; role := p->>'role'; venue := p->>'venue'; crowd := p->>'crowd'; tm := nullif(trim(p->>'team'), ''); op := nullif(trim(p->>'opp'), '');
  if length(tm) > 80 or length(op) > 80 or tm = op then raise exception 'Bad team'; end if;
  if sport is null or sport !~ '^[a-z0-9_]{2,40}$' then raise exception 'Pick a sport'; end if;
  if market is null or market not in ('spreads','h2h','totals','prop') then raise exception 'Pick a market'; end if;
  if sport <> 'all' and market <> 'prop' and not priv.lab_market(sport, market) then raise exception 'That market can''t be replayed for this sport'; end if;
  if role not in ('fav','dog') or venue not in ('home','away') then raise exception 'Bad side'; end if;
  if market = 'prop' then
    stat := p->>'stat'; crowd := null; if stat is null or length(stat) > 60 or stat !~ '^[a-z0-9_]+$' then raise exception 'Pick what to bet on'; end if;
    kind := priv.lab_kind(stat); if kind is null then raise exception 'That market can''t be replayed'; end if;
    if sport = 'all' then raise exception 'Pick one sport for that market'; end if;
    if kind = 'ou' and coalesce(pick, '') not in ('over','under') then raise exception 'Pick over or under'; end if;
    if kind = 'yn' and coalesce(pick, '') not in ('yes','no') then raise exception 'Pick yes or no'; end if;
    if kind = 'side' then if stat !~ '^h2h_3_way' or pick is distinct from 'draw' then pick := null; end if; if coalesce(pick, role, venue, tm, op) is null then raise exception 'Pick a side'; end if; end if;
    who := nullif(p->'players', 'null'::jsonb);
    if who is not null then
      if stat !~ '^(player|batter|pitcher)_' then who := null;
      elsif jsonb_typeof(who) <> 'array' or jsonb_array_length(who) not between 1 and 12 or exists (select 1 from jsonb_array_elements(who) x where jsonb_typeof(x) <> 'string' or length(x #>> '{}') not between 1 and 80) then raise exception 'Bad players'; end if; end if;
    if p->'at' is not null and p->'at' <> 'null'::jsonb then
      if jsonb_typeof(p->'at') <> 'number' or abs((p->>'at')::numeric) > 1000 then raise exception 'Bad line'; end if;
      if kind = 'ou' or stat ~ '^spreads' then ex := (p->>'at')::numeric; end if; end if;
  elsif market = 'totals' then
    if pick is null or pick not in ('over','under') then raise exception 'Pick over or under'; end if;
    role := null; venue := null; crowd := null;
  else
    pick := null;
    if role not in ('fav','dog') or venue not in ('home','away') or crowd not in ('with','fade') then raise exception 'Bad side'; end if;
    if crowd is not null and market <> 'spreads' then raise exception 'Players'' share is only kept for spreads'; end if;
    if coalesce(role, venue, crowd, tm, op) is null then raise exception 'Pick a side'; end if;
  end if;
  if market <> 'h2h' then ln := priv.lab_range(p->'line', 0, 500, case market when 'totals' then 'total' else 'spread' end); end if;
  if ex is not null then ln := null; end if;
  price := priv.lab_range(p->'price', 1.01, 1000, 'price');
  if market <> 'prop' and p->'move' is not null and p->'move' <> 'null'::jsonb then
    mv := p->'move';
    if jsonb_typeof(mv) <> 'object' or jsonb_typeof(mv->'by') is distinct from 'number' or coalesce(mv->>'dir', '') not in ('up','down','for','against')
       or (mv->>'dir' in ('up','down')) <> (market = 'totals') then raise exception 'Bad line move'; end if;
    if (mv->>'by')::numeric < 0.1 or (mv->>'by')::numeric > 50 then raise exception 'That line move is out of range'; end if;
    mv := jsonb_build_object('dir', mv->>'dir', 'by', (mv->>'by')::numeric);
  end if;
  rest := priv.lab_range(p->'rest', 0, 30, 'days off');
  if rest is not null and (market in ('totals','prop') or sport not in ('americanfootball_nfl','basketball_nba','icehockey_nhl')) then raise exception 'Days off can only be counted for an NFL, NBA or NHL team'; end if;
  wd := nullif(p->'days', 'null'::jsonb);
  if wd is not null and (jsonb_typeof(wd) <> 'array' or jsonb_array_length(wd) not between 1 and 7 or exists (select 1 from jsonb_array_elements(wd) x where x::text !~ '^[0-6]$')) then raise exception 'Bad days'; end if;
  tod := priv.lab_range(p->'time', 0, 24, 'time'); if market <> 'totals' then gt := priv.lab_range(p->'gt', 0, 500, 'total'); end if;
  aft := p->>'after'; if aft not in ('w','l') then raise exception 'Bad condition'; end if; if market = 'totals' then aft := null; end if;
  ab := nullif(p->'absent', 'null'::jsonb);
  if ab is not null then if coalesce(ab->>'key', '') !~ '^[a-z]{2,60}$' or length(coalesce(ab->>'name', '')) not between 1 and 80 then raise exception 'Bad player'; end if; ab := jsonb_build_object('name', ab->>'name', 'key', ab->>'key'); end if;
  st := coalesce(nullif(p->'stake', 'null'::jsonb), '{"kind":"flat","amount":2}');
  if jsonb_typeof(st) <> 'object' or jsonb_typeof(st->'amount') is distinct from 'number' or coalesce(st->>'kind', '') not in ('flat','pct') then raise exception 'Bad stake'; end if;
  st := jsonb_build_object('kind', st->>'kind', 'amount', round((st->>'amount')::numeric, 2));
  if st->>'kind' = 'flat' and ((st->>'amount')::numeric < 1 or (st->>'amount')::numeric > 1000000) then raise exception 'Stake must be between $1 and $1,000,000'; end if;
  if st->>'kind' = 'pct' and ((st->>'amount')::numeric < 0.1 or (st->>'amount')::numeric > 25) then raise exception 'Stake must be between 0.1%% and 25%% of the bankroll'; end if;
  if jsonb_typeof(coalesce(p->'hours', '3')) <> 'number' then raise exception 'Bad bet time'; end if;
  hrs := coalesce((p->>'hours')::numeric, 3);
  if market = 'prop' then hrs := 0; end if;
  if hrs < 0 or hrs > 72 then raise exception 'A bet can go in up to 72 hours before the start'; end if;
  if crowd is not null and hrs <> 0 then raise exception 'Players'' share is counted in the last hour, so this bet has to go in at the close'; end if;
  if coalesce(p->>'from', '2020-01-01') !~ '^\d{4}-\d\d-\d\d$' or coalesce(p->>'to', '2020-01-01') !~ '^\d{4}-\d\d-\d\d$' then raise exception 'Bad date'; end if;
  begin d1 := (p->>'from')::date; d2 := (p->>'to')::date; exception when others then raise exception 'Bad date'; end;
  if d1 > d2 then raise exception 'The dates are the wrong way round'; end if;
  return jsonb_strip_nulls(jsonb_build_object('sport', sport, 'market', market, 'pick', pick, 'team', tm, 'opp', op, 'role', role, 'venue', venue, 'crowd', crowd, 'move', mv, 'hours', hrs, 'from', d1, 'to', d2, 'stat', stat, 'players', who, 'at', ex, 'days', wd, 'after', aft, 'absent', ab))
    || jsonb_build_object('stake', st) || case when ln is null then '{}' else jsonb_build_object('line', ln) end
    || case when price is null then '{}' else jsonb_build_object('price', price) end || case when rest is null then '{}' else jsonb_build_object('rest', rest) end
    || case when tod is null then '{}' else jsonb_build_object('time', tod) end || case when gt is null then '{}' else jsonb_build_object('gt', gt) end;
end $$;

-- The conditions about the game rather than the price. p_team: the team bet on, null when the bet isn't on one
create or replace function priv.lab_when(ru jsonb, p_match bigint, p_sport text, p_ct timestamptz, p_home text, p_away text, p_team text) returns boolean language plpgsql stable security definer set search_path to 'public' as $$
declare ny timestamp := p_ct at time zone 'America/New_York'; h numeric := extract(hour from ny) + extract(minute from ny) / 60; v numeric; res text;
begin
  if ru ? 'days' and not ru->'days' @> to_jsonb(extract(dow from ny)::int) then return false; end if;
  if ru ? 'time' and (h < coalesce((ru->'time'->>0)::numeric, 0) or h >= coalesce((ru->'time'->>1)::numeric, 24)) then return false; end if;
  if ru ? 'gt' then
    select x.point into v from line_history x where x.match_id = p_match and x.market_key = 'totals' and x.label = 'Over' and x.at <= p_ct order by x.at desc, x.id desc limit 1;
    if v is null or v < coalesce((ru->'gt'->>0)::numeric, 0) or v > coalesce((ru->'gt'->>1)::numeric, 1e9) then return false; end if; end if;
  if ru ? 'after' then
    select case when m.result = 'draw' then 'd' when (m.result = 'home') = (m.home = p_team) then 'w' else 'l' end into res from matches m
     where m.source = 'odds_api' and m.sport_key = p_sport and m.status = 'settled' and m.result is not null and p_team in (m.home, m.away) and m.commence_time < p_ct order by m.commence_time desc limit 1;
    if res is distinct from ru->>'after' then return false; end if; end if;
  if ru ? 'absent' then
    if not exists (select 1 from lab_facts f where f.match_id = p_match and jsonb_array_length(f.facts->'who') > 0 and not f.facts->'who' ? (ru->'absent'->>'key')) then return false; end if;
    -- his team: the one he last played for before this game, or first after it
    select case when (f.facts->'s'->>(ru->'absent'->>'name'))::int = 1 then m.home else m.away end into res from lab_facts f join matches m on m.id = f.match_id
     where m.sport_key = p_sport and f.facts->'s' ? (ru->'absent'->>'name') order by m.commence_time > p_ct, abs(extract(epoch from m.commence_time - p_ct)) limit 1;
    if res is null or res not in (p_home, p_away) then return false; end if; end if;
  return true;
end $$;

-- Replays a checked rule. p_bank: the bankroll a % stake starts from. The newest 3,000 games at most, and never more than 400 days back.
-- bets: one row each, oldest first: [start (epoch seconds), profit, stake, 1 won / 0 refunded / -1 lost, price, point, chance of
--   winning the two prices imply with the margin removed, profit of the same stake split evenly over both sides (what a coin flip makes
--   on average), last price before the start, last point, sport (place in `sports`), 1 favourite / -1 underdog, 1 home / 0 away, null where nobody plays at home]
create or replace function priv.lab_replay(p_rule jsonb, p_bank numeric) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare
  ru jsonb := p_rule; sp text := ru->>'sport'; mk text := ru->>'market'; hrs numeric := (ru->>'hours')::numeric; cap constant int := 3000;
  r_role text := ru->>'role'; r_venue text := ru->>'venue'; r_crowd text := ru->>'crowd'; r_team text := ru->>'team'; r_opp text := ru->>'opp'; mv_dir text := ru->'move'->>'dir'; mv_by numeric := (ru->'move'->>'by')::numeric;
  lo timestamptz := greatest(coalesce((ru->>'from')::date::timestamp at time zone 'America/New_York', '-infinity'), now() - interval '400 days');
  hi timestamptz := least(coalesce(((ru->>'to')::date + 1)::timestamp at time zone 'America/New_York', 'infinity'), now());
  pct boolean := ru->'stake'->>'kind' = 'pct'; amt numeric := (ru->'stake'->>'amount')::numeric; bank numeric := p_bank;
  r record; st numeric; pf numeric; games int := 0; skipped int := 0; n int := 0; w int := 0; l int := 0; ps int := 0; staked numeric := 0; profit numeric := 0; broke int := 0;
  more boolean := ru ?| array['days','time','gt','after','absent'];
  d1 timestamptz; d2 timestamptz; out jsonb[] := '{}'; cum numeric[] := '{0}'; sports text[] := '{}'; k int; last jsonb[] := '{}'; spark jsonb;
begin
  for r in
    with g0 as (
      select m.id, m.sport_key sk, m.home, m.away, m.commence_time ct, m.commence_time - make_interval(secs => hrs * 3600) bt, m.result,
             case when m.sport_key = 'soccer' then (m.info->'reg'->>'h')::int else m.home_score end hs, -- soccer bets are on 90 minutes, not extra time
             case when m.sport_key = 'soccer' then (m.info->'reg'->>'a')::int else m.away_score end aws
        from matches m
       where m.source = 'odds_api' and m.status = 'settled' and m.commence_time >= lo and m.commence_time < hi and (sp = 'all' or m.sport_key = sp) and priv.lab_market(m.sport_key, mk)
         and m.info->>'kind' is distinct from 'field' -- a golf tournament: home is its name and away the tour, not two sides
       order by m.commence_time desc, m.id desc limit cap),
    g as (select * from g0 where case when mk = 'h2h' then result is not null else hs is not null and aws is not null end),
    -- each team's game before this one, for days off
    prev as materialized (
      select t.id, t.team, lag(t.ct) over (partition by t.team order by t.ct, t.id) was from (
        select m.id, x.team, m.commence_time ct from matches m cross join lateral (values (m.home), (m.away)) x(team)
         where ru->'rest' is not null and m.source = 'odds_api' and m.sport_key = sp and m.status <> 'void' and m.commence_time >= lo - interval '45 days' and m.commence_time < hi) t),
    px as (
      select g.*, a.price ap, a.point apt, b.price bp, b.point bpt,
             coalesce(a.price > 1 and b.price > 1 and case mk when 'spreads' then a.point = -b.point when 'totals' then a.point = b.point else true end, false) ok
        from g
        left join lateral (select h.price, h.point from line_history h where h.match_id = g.id and h.market_key = mk and h.label = case mk when 'totals' then 'Over' else g.home end and h.at <= g.bt order by h.at desc, h.id desc limit 1) a on true
        left join lateral (select h.price, h.point from line_history h where h.match_id = g.id and h.market_key = mk and h.label = case mk when 'totals' then 'Under' else g.away end and h.at <= g.bt order by h.at desc, h.id desc limit 1) b on true),
    -- both sides of every priced game, with what the rule can ask about each (nobody plays at home in tennis, golf or a fight: LAB_NOHOME in js/lab-rule.js)
    s as (
      select px.id, px.sk, px.home, px.away, px.ct, px.bt, x.label, x.price, x.point, x.other, x.isa, case when mk = 'totals' or px.sk ~ '^(tennis|golf|mma|ufc)' then null else x.isa end at_home,
             case when mk = 'spreads' then case when x.point < 0 then 'fav' when x.point > 0 then 'dog' end when mk = 'h2h' then case when x.price < x.other then 'fav' when x.price > x.other then 'dog' end end side,
             case when mk = 'h2h' then case px.result when 'draw' then case when exists (select 1 from line_history h where h.match_id = px.id and h.market_key = 'h2h' and h.label = 'Draw') then -1 else 0 end
                                                      when case when x.isa then 'home' else 'away' end then 1 else -1 end
                  when mk = 'totals' then sign((px.hs + px.aws - x.point) * case when x.isa then 1 else -1 end)::int
                  else sign(case when x.isa then px.hs - px.aws else px.aws - px.hs end + x.point)::int end res
        from px cross join lateral (values (case mk when 'totals' then 'Over' else px.home end, px.ap, px.apt, px.bp, true), (case mk when 'totals' then 'Under' else px.away end, px.bp, px.bpt, px.ap, false)) x(label, price, point, other, isa)
       where px.ok),
    hit as (
      select s.* from s
       where (mk <> 'totals' or s.isa = (ru->>'pick' = 'over')) and (r_role is null or s.side = r_role) and (r_venue is null or s.at_home = (r_venue = 'home'))
         and (r_team is null or r_team = case when mk = 'totals' and r_team = s.away or mk <> 'totals' and not s.isa then s.away else s.home end)
         and (r_opp is null or r_opp = case when mk = 'totals' and r_opp = s.away or mk <> 'totals' and s.isa then s.away else s.home end)
         and (ru->'line' is null or (abs(s.point) >= coalesce((ru->'line'->>0)::numeric, 0) and abs(s.point) <= coalesce((ru->'line'->>1)::numeric, 1e9)))
         and (ru->'price' is null or (s.price >= coalesce((ru->'price'->>0)::numeric, 0) and s.price <= coalesce((ru->'price'->>1)::numeric, 1e9)))
         and (r_crowd is null or exists (select 1 from priv.crowd c where c.match_id = s.id and not c.skipped and c.at <= s.ct and (s.label = c.crowd_label) = (r_crowd = 'with')))
         and (ru->'rest' is null or exists (select 1 from prev p where p.id = s.id and p.team = s.label
               and (s.ct at time zone 'America/New_York')::date - (p.was at time zone 'America/New_York')::date - 1 between coalesce((ru->'rest'->>0)::numeric, 0) and coalesce((ru->'rest'->>1)::numeric, 1e9)))
         -- moved since the opening line: the one standing 4 hours after the market was first seen, as the first hours can hold a junk price (as in get_movers)
         and (mv_dir is null or exists (
               select 1 from (select min(h.at) + interval '4 hours' t from line_history h where h.match_id = s.id and h.market_key = mk and h.label = s.label) f
                 cross join lateral (select h.price, h.point from line_history h where h.match_id = s.id and h.market_key = mk and h.label = s.label and h.at <= f.t order by h.at desc, h.id desc limit 1) o
                where f.t <= s.bt and case mk when 'h2h' then (1 / s.price - 1 / o.price) * 100 when 'spreads' then o.point - s.point else s.point - o.point end
                      * case when mv_dir in ('for','up') then 1 else -1 end >= mv_by))
         and (not more or priv.lab_when(ru, s.id, s.sk, s.ct, s.home, s.away, case when mk <> 'totals' then s.label end)))
    select c.games, c.skipped, c.d1, c.d2, h.*, z.price cp, z.point cpt
      from (select (select count(*) from g) games, (select count(*) from px where not ok) skipped, (select min(ct) from g) d1, (select max(ct) from g) d2) c
      left join hit h on true
      left join lateral (select x.price, x.point from line_history x where hrs > 0 and x.match_id = h.id and x.market_key = mk and x.label = h.label and x.at <= h.ct order by x.at desc, x.id desc limit 1) z on true
     order by h.ct, h.id
  loop
    games := r.games; skipped := r.skipped; d1 := r.d1; d2 := r.d2;
    continue when r.id is null;
    st := case when pct then round(bank * amt / 100, 2) else amt end;
    if st < 0.01 then broke := broke + 1; continue; end if;
    pf := case r.res when 1 then round(st * r.price, 2) - st when 0 then 0 else -st end;
    bank := bank + pf; n := n + 1; staked := staked + st; profit := profit + pf; cum := cum || profit;
    if r.res = 1 then w := w + 1; elsif r.res = 0 then ps := ps + 1; else l := l + 1; end if;
    k := array_position(sports, r.sk); if k is null then sports := sports || r.sk; k := cardinality(sports); end if;
    out := out || jsonb_build_array(extract(epoch from r.ct)::bigint, pf, st, r.res, r.price, r.point, round((1 / r.price) / (1 / r.price + 1 / r.other), 4),
      round(case r.res when 1 then st * (r.price - 1) - st when 0 then 0 else st * (r.other - 1) - st end / 2, 4), r.cp, r.cpt, k - 1,
      case r.side when 'fav' then 1 when 'dog' then -1 end, case when r.at_home then 1 when not r.at_home then 0 end);
    last := last || jsonb_build_object('at', r.ct, 'sport_key', r.sk, 'home', r.home, 'away', r.away, 'label', r.label, 'point', r.point, 'price', r.price, 'res', r.res, 'profit', pf);
  end loop;
  select jsonb_agg(cum[i] order by i) into spark from (select distinct round(1 + (cardinality(cum) - 1) * q / 23.0)::int i from generate_series(0, 23) q) z;
  return jsonb_build_object('rule', ru, 'games', games, 'skipped', skipped, 'capped', games >= cap, 'first', d1, 'latest', d2, 'n', n, 'w', w, 'l', l, 'p', ps, 'staked', staked, 'profit', profit, 'broke', broke,
    'bank', case when pct then p_bank end, 'spark', spark, 'sports', to_jsonb(sports), 'bets', to_jsonb(out), 'last', to_jsonb(last[greatest(1, cardinality(last) - 11):]));
end $$;

-- The same for every other market: player props, halves and quarters, team totals, overtime. One bet a game (and a player), at the last price
-- before the start: the main line, or with `at` the recorded line nearest to it. Graded from lab_facts; a player who didn't play is no bet.
--   bets carry one thing more at the end: the player (place in `players`). The other side's price is unknown for a market with only a yes
create or replace function priv.lab_replay_prop(p_rule jsonb, p_bank numeric) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare
  ru jsonb := p_rule; sp text := ru->>'sport'; k text := ru->>'stat'; kind text := priv.lab_kind(k); cap constant int := 3000;
  per text := coalesce(substring(k from '_(q[1-4]|h[12]|p[1-3]|1st_[1-9]_innings)$'), 'full'); base text := regexp_replace(k, '_(q[1-4]|h[12]|p[1-3]|1st_[1-9]_innings)$', '');
  isp boolean := k ~ '^(player|batter|pitcher)_'; alt text := case when k ~ '^(player|batter|pitcher|total_tds)' then k || '_alternate' else 'alternate_' || k end; ex numeric := (ru->>'at')::numeric;
  who text[] := case when ru ? 'players' then array(select jsonb_array_elements_text(ru->'players')) end; pk text := ru->>'pick'; r_role text := ru->>'role'; r_venue text := ru->>'venue'; r_team text := ru->>'team'; r_opp text := ru->>'opp';
  lo timestamptz := greatest(coalesce((ru->>'from')::date::timestamp at time zone 'America/New_York', '-infinity'), now() - interval '400 days');
  hi timestamptz := least(coalesce(((ru->>'to')::date + 1)::timestamp at time zone 'America/New_York', 'infinity'), now());
  more boolean := ru ?| array['days','time','gt','after','absent'];
  pct boolean := ru->'stake'->>'kind' = 'pct'; amt numeric := (ru->'stake'->>'amount')::numeric; bank numeric := p_bank;
  r record; st numeric; pf numeric; games int := 0; skipped int := 0; n int := 0; w int := 0; l int := 0; ps int := 0; staked numeric := 0; profit numeric := 0; broke int := 0; capped boolean := false;
  d1 timestamptz; d2 timestamptz; out jsonb[] := '{}'; cum numeric[] := '{0}'; names text[] := '{}'; i int; last jsonb[] := '{}'; spark jsonb;
begin
  for r in
    with m as materialized (select m.id, m.home, m.away, m.commence_time ct, f.facts from matches m join lab_facts f on f.match_id = m.id and f.facts is not null
        where m.source = 'odds_api' and m.status = 'settled' and m.sport_key = sp and m.commence_time >= lo and m.commence_time < hi),
    -- a line is one number with its two sides: a is over, yes, odd or the home team; b the other; c the draw. pt is the home team's for a spread
    o as (select m.id, coalesce(o.player, '') pl, case when base = 'spreads' then case when o.label = m.home then o.point else -o.point end else coalesce(o.point, 0) end pt, o.price, o.updated_at at,
                 case when o.label in ('Over','Yes','Odd') or o.label = m.home then 'a' when o.label in ('Under','No','Even') or o.label = m.away then 'b' when o.label = 'Draw' then 'c' end sd
            from m join outcomes o on o.match_id = m.id
           where (o.market_key = k or ex is not null and o.market_key = alt) and o.updated_at <= m.ct and o.price > 1 and (who is null or o.player = any(who))),
    ln as (select o.id, o.pl, o.pt, max(o.at) at, (array_agg(o.price order by o.at desc) filter (where sd = 'a'))[1] a, (array_agg(o.price order by o.at desc) filter (where sd = 'b'))[1] b, (array_agg(o.price order by o.at desc) filter (where sd = 'c'))[1] c
             from o where sd is not null group by 1, 2, 3),
    top as (select distinct on (q.id, q.pl) q.* from (select ln.*, max(ln.at) over (partition by ln.id, ln.pl) mx from ln) q
             where case when pk in ('over','yes') then a is not null when pk in ('under','no') then b is not null when pk = 'draw' then c is not null else a is not null and b is not null end
               and (ex is null or abs(abs(q.pt) - abs(ex)) <= greatest(0.5, abs(ex) * 0.05))
             order by q.id, q.pl, case when ex is not null then abs(abs(q.pt) - abs(ex)) end, (a is not null and b is not null) desc, (q.at >= q.mx - interval '20 minutes') desc, abs(1 / coalesce(a, 100) - 1 / coalesce(b, case when a is null then 100 else a / (a - 1) end)), abs(1 / coalesce(a, b) - 0.5), q.at desc),
    s as (select t.*, m.home, m.away, m.ct, (m.facts->'score'->per->>0)::numeric sh, (m.facts->'score'->per->>1)::numeric sa, m.facts,
                 case when isp then (m.facts->'s'->>t.pl)::int = 1 when base = 'team_totals' then t.pl = m.home when kind = 'side' and pk is null then z.isa end at_home, -- whose team the bet is on
                 case when kind = 'side' then case when pk = 'draw' then null else z.isa end else pk in ('over','yes') end isa
            from top t join m on m.id = t.id cross join lateral (select x isa from unnest(case when kind = 'side' and pk is null then array[true, false] else array[true] end) x) z),
    v as (select s.*, case when s.isa is null then s.c when s.isa then s.a else s.b end price, case when s.isa is null then null when s.isa then s.b else s.a end other, case when base = 'spreads' and not s.isa then -s.pt else s.pt end point,
                 case when s.at_home then s.home when not s.at_home then s.away end tm, case when s.at_home then s.away when not s.at_home then s.home end vs,
                 case when isp then (s.facts->'v'->k->>s.pl)::numeric when base in ('totals') then s.sh + s.sa when base = 'team_totals' then case when s.at_home then s.sh else s.sa end
                      when base = 'odd_even' then (s.sh + s.sa)::int % 2 when base = 'btts' then case when s.sh > 0 and s.sa > 0 then 1 else 0 end when base in ('spreads','h2h','h2h_3_way') then s.sh - s.sa else (s.facts->'x'->>base)::numeric end val
            from s),
    hit as (select v.*, case when val is null then null when kind = 'ou' then sign(val - pt) * case when isa then 1 else -1 end when kind = 'yn' then case when (val >= 1) = isa then 1 else -1 end
                 when base = 'spreads' then sign(val + pt) * case when isa then 1 else -1 end when base = 'h2h' then sign(val) * case when isa then 1 else -1 end
                 when base = 'h2h_3_way' then case when isa is null then case when val = 0 then 1 else -1 end when sign(val) = case when isa then 1 else -1 end then 1 else -1 end
                 else case when (val = 1) = isa then 1 else -1 end end res
            from v
           where v.price is not null and (r_venue is null or v.at_home = (r_venue = 'home')) and (r_team is null or case when v.at_home is null then r_team in (v.home, v.away) else v.tm = r_team end) and (r_opp is null or case when v.at_home is null then r_opp in (v.home, v.away) else v.vs = r_opp end)
             and (kind <> 'side' or r_role is null or case when base = 'spreads' then case when v.point < 0 then 'fav' when v.point > 0 then 'dog' end else case when v.price < v.other then 'fav' when v.price > v.other then 'dog' end end = r_role)
             -- for a player or a team total, the favourite is the team laying points in the full game
             and (kind = 'side' or r_role is null or exists (select 1 from (select h.point from line_history h where h.match_id = v.id and h.market_key = 'spreads' and h.label = v.tm and h.at <= v.ct order by h.at desc, h.id desc limit 1) h where case when r_role = 'fav' then h.point < 0 else h.point > 0 end))
             and (ru->'line' is null or abs(v.point) between coalesce((ru->'line'->>0)::numeric, 0) and coalesce((ru->'line'->>1)::numeric, 1e9))
             and (ru->'price' is null or v.price between coalesce((ru->'price'->>0)::numeric, 0) and coalesce((ru->'price'->>1)::numeric, 1e9))
             and (not more or priv.lab_when(ru, v.id, sp, v.ct, v.home, v.away, v.tm))),
    few as (select * from hit where res is not null order by ct desc, id desc, pl limit cap)
    select c.*, h.* from (select (select count(distinct o.id) from o) games, (select count(*) from hit where res is null) skipped, (select count(*) from hit where res is not null) > cap capped, (select min(ct) from m) d1, (select max(ct) from m) d2) c left join few h on true order by h.ct, h.id, h.pl
  loop
    games := r.games; skipped := r.skipped; capped := r.capped; d1 := r.d1; d2 := r.d2;
    continue when r.id is null;
    st := case when pct then round(bank * amt / 100, 2) else amt end;
    if st < 0.01 then broke := broke + 1; continue; end if;
    pf := case r.res when 1 then round(st * r.price, 2) - st when 0 then 0 else -st end;
    bank := bank + pf; n := n + 1; staked := staked + st; profit := profit + pf; cum := cum || profit;
    if r.res = 1 then w := w + 1; elsif r.res = 0 then ps := ps + 1; else l := l + 1; end if;
    i := null; if isp then i := array_position(names, r.pl); if i is null then names := names || r.pl; i := cardinality(names); end if; end if;
    out := out || jsonb_build_array(extract(epoch from r.ct)::bigint, pf, st, r.res, r.price, case when kind = 'ou' or base = 'spreads' then r.point end, round(case when r.other is null then 1 / r.price else (1 / r.price) / (1 / r.price + 1 / r.other + case when r.c is null then 0 else 1 / r.c end) end, 4),
      0, null, null, 0, null, case when r.at_home then 1 when not r.at_home then 0 end, i - 1);
    last := last || jsonb_build_object('at', r.ct, 'sport_key', sp, 'home', r.home, 'away', r.away, 'label', case when kind = 'side' then coalesce(r.tm, 'Draw') else pk end, 'player', case when isp or base = 'team_totals' then r.pl end, 'point', case when kind = 'ou' or base = 'spreads' then r.point end, 'price', r.price, 'res', r.res, 'profit', pf,
      'val', case when isp and kind = 'ou' then r.val end);
  end loop;
  select jsonb_agg(cum[j] order by j) into spark from (select distinct round(1 + (cardinality(cum) - 1) * q / 23.0)::int j from generate_series(0, 23) q) z;
  return jsonb_build_object('rule', ru, 'games', games, 'skipped', skipped, 'capped', capped, 'first', d1, 'latest', d2, 'n', n, 'w', w, 'l', l, 'p', ps, 'staked', staked, 'profit', profit, 'broke', broke,
    'bank', case when pct then p_bank end, 'spark', spark, 'sports', jsonb_build_array(sp), 'players', to_jsonb(names), 'bets', to_jsonb(out), 'last', to_jsonb(last[greatest(1, cardinality(last) - 11):]));
end $$;

-- Everything the lab knows by name, for the reader: { sport: { players: [names], stats: { market: games } } }
create or replace function public.get_lab_players() returns json language sql stable security definer set search_path to 'public' as $$
  with f as materialized (select m.sport_key sk, f.match_id id, f.facts from lab_facts f join matches m on m.id = f.match_id where f.facts is not null),
    p as (select f.sk, json_agg(distinct x) j from f cross join lateral jsonb_object_keys(f.facts->'s') x group by 1),
    v as (select q.sk, json_object_agg(q.x, q.n) j from (select f.sk, x, count(*) n from f cross join lateral jsonb_object_keys(f.facts->'v') x group by 1, 2) q group by 1)
  select coalesce(json_object_agg(g.sk, json_build_object('games', g.n, 'players', coalesce(p.j, '[]'::json), 'stats', coalesce(v.j, '{}'::json))), '{}'::json) from (select sk, count(*) n from f group by 1) g left join p on p.sk = g.sk left join v on v.sk = g.sk
$$;

create or replace function priv.lab_run(p_rule jsonb, p_bank numeric) returns jsonb language sql stable security definer set search_path to 'public' as
$$ select case when p_rule->>'market' = 'prop' then priv.lab_replay_prop(p_rule, p_bank) else priv.lab_replay(p_rule, p_bank) end $$;

create or replace function priv.lab_summary(p jsonb) returns jsonb language sql immutable as
$$ select jsonb_build_object('n', p->'n', 'w', p->'w', 'l', p->'l', 'p', p->'p', 'staked', p->'staked', 'profit', p->'profit', 'spark', p->'spark') $$;

-- The sports with games to replay and the teams in them (a name can come twice): how many have a recorded price for each market, and how many have a counted crowd
create or replace function public.get_lab_sports() returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(q order by q.games desc, q.sport_key), '[]'::json) from (
    select x.sport_key, count(*) games, min(x.commence_time) first, count(*) filter (where x.s) spreads, count(*) filter (where x.w) h2h, count(*) filter (where x.t) totals, count(*) filter (where x.c) crowd, array_agg(distinct x.home) || array_agg(distinct x.away) teams
      from (select m.sport_key, m.commence_time, m.home, m.away,
              priv.lab_market(m.sport_key, 'spreads') and exists (select 1 from line_history h where h.match_id = m.id and h.market_key = 'spreads' and h.at <= m.commence_time) s,
              m.result is not null and exists (select 1 from line_history h where h.match_id = m.id and h.market_key = 'h2h' and h.at <= m.commence_time) w,
              priv.lab_market(m.sport_key, 'totals') and exists (select 1 from line_history h where h.match_id = m.id and h.market_key = 'totals' and h.at <= m.commence_time) t,
              exists (select 1 from priv.crowd c where c.match_id = m.id and not c.skipped) c
              from matches m where m.source = 'odds_api' and m.status = 'settled' and m.sport_key is not null and m.info->>'kind' is distinct from 'field' and m.commence_time > now() - interval '400 days' and m.commence_time < now()
             order by m.commence_time desc limit 20000) x
     where x.s or x.w or x.t group by 1) q
$$;

create or replace function public.get_strategies(p_player uuid) returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(json_build_object('id', s.id, 'name', s.name, 'rule', s.rule, 'summary', s.summary, 'ran_at', s.ran_at) order by s.id desc), '[]'::json) from strategies s where s.player_id = p_player
$$;

-- Replays a rule. With p_id it is one of the player's saved ones instead, and its summary is brought up to date.
create or replace function public.run_strategy(p_player uuid, p_rule jsonb default null, p_id bigint default null) returns json language plpgsql security definer set search_path to 'public' as $$
declare ru jsonb := p_rule; bank numeric; o jsonb;
begin
  select starting_balance into bank from players where id = p_player;
  if not found then raise exception 'Player not found'; end if;
  if p_id is not null then
    select rule into ru from strategies where id = p_id and player_id = p_player;
    if not found then raise exception 'That strategy is gone'; end if;
  end if;
  o := priv.lab_run(priv.lab_rule(ru), bank);
  if p_id is not null then update strategies set summary = priv.lab_summary(o), ran_at = now() where id = p_id and player_id = p_player; end if;
  return o;
end $$;

-- Saves a new strategy (p_id null), or changes the name, the rule or both of one the player has. Returns its id.
create or replace function public.save_strategy(p_player uuid, p_name text, p_rule jsonb default null, p_id bigint default null) returns bigint language plpgsql security definer set search_path to 'public' as $$
declare nm text := trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')); bank numeric; ru jsonb; o jsonb; v bigint;
begin
  select starting_balance into bank from players where id = p_player for update; -- one save at a time, so the limit holds
  if not found then raise exception 'Player not found'; end if;
  if length(nm) = 0 then raise exception 'Give it a name'; end if;
  if length(nm) > 60 then raise exception 'Names can be up to 60 characters'; end if;
  if p_id is not null and not exists (select 1 from strategies where id = p_id and player_id = p_player) then raise exception 'That strategy is gone'; end if;
  if p_id is null and p_rule is null then raise exception 'Bad rule'; end if;
  if p_id is null and (select count(*) from strategies where player_id = p_player) >= 30 then raise exception 'You can keep 30 strategies. Delete one first'; end if;
  if p_rule is not null then ru := priv.lab_rule(p_rule); o := priv.lab_summary(priv.lab_run(ru, bank)); end if;
  if p_id is null then insert into strategies (player_id, name, rule, summary, ran_at) values (p_player, nm, ru, o, now()) returning id into v;
  else update strategies set name = nm, rule = coalesce(ru, rule), summary = coalesce(o, summary), ran_at = case when o is null then ran_at else now() end, updated_at = now() where id = p_id and player_id = p_player returning id into v; end if;
  return v;
end $$;

create or replace function public.delete_strategy(p_player uuid, p_id bigint) returns void language sql security definer set search_path to 'public' as
$$ delete from strategies where id = p_id and player_id = p_player $$;

revoke execute on function priv.lab_market(text,text), priv.lab_range(jsonb,numeric,numeric,text), priv.lab_rule(jsonb), priv.lab_replay(jsonb,numeric), priv.lab_summary(jsonb), priv.lab_kind(text), priv.lab_replay_prop(jsonb,numeric), priv.lab_run(jsonb,numeric), priv.lab_when(jsonb,bigint,text,timestamptz,text,text,text), public.lab_todo(int) from public, anon, authenticated;
grant execute on function public.lab_todo(int) to service_role;
grant execute on function public.get_lab_sports(), public.get_lab_players(), public.get_strategies(uuid), public.run_strategy(uuid,jsonb,bigint), public.save_strategy(uuid,text,jsonb,bigint), public.delete_strategy(uuid,bigint) to anon, authenticated;

-- The job that writes lab_facts. The address and the Authorization header are copied from the cricket job, so neither is written here.
do $$ declare c text; a text; u text; begin
  if to_regclass('cron.job') is null then return; end if; -- the tests' database has no cron
  execute 'select command from cron.job where jobname = ''cricket-sync''' into c; a := substring(c from 'Bearer [A-Za-z0-9._-]+'); u := substring(c from 'https?://[^/'']+/functions/v1/');
  if a is null or u is null then raise warning 'no cricket-sync job to copy the address and key from: lab-facts not scheduled'; return; end if;
  execute format('select cron.schedule(%L, %L, %L)', 'lab-facts', '2-57/5 * * * *', format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'',''application/json'',''Authorization'',%L), body := ''{}''::jsonb, timeout_milliseconds := 60000)', u || 'lab', a));
end $$;

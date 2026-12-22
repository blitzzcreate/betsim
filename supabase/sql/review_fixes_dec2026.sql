-- Fixes from the December 2026 review. Applied as migrations review_fixes_dec2026 and movers_ignore_price_spikes.
--
-- 1. Junk first prices. When a market first opens, its first prices can be far off for a few hours (games) or days (futures).
--    They stay stored, but a "biggest move" is no longer measured from them.
-- 2. The monthly rank uses the leaderboard's number: profit against your starting bankroll. 10 settled bets to get a rank.
-- 3. Model accuracy: how many pairs should have hit together, given how often the single lines in them really hit.

-- a futures pick's daily prices without the junk: a one-day spike of 15+ points from the days on both sides takes the nearer day's
-- price, and in the first 5 days everything up to the last jump of 15+ points is skipped (index.html: fhClean)
create or replace function priv.fut_clean(d jsonb) returns jsonb language sql immutable set search_path to '' as $$
  with e as (select o, v, (v ->> 1)::numeric p, lag((v ->> 1)::numeric) over (order by o) a, lead((v ->> 1)::numeric) over (order by o) b
               from jsonb_array_elements(d) with ordinality t(v, o)),
  s as (select o, case when least(p - a, p - b) >= 15 then greatest(a, b) when greatest(p - a, p - b) <= -15 then least(a, b) else p end p, v from e),
  k as (select max(o) k from (select o, p, lead(p) over (order by o) nx from s) j where o <= 5 and abs(p - nx) >= 15)
  select jsonb_agg(jsonb_build_array(v -> 0, p) order by o) from s, k where o > coalesce(k.k, 0) $$;

create or replace function public.fut_movers(p_sport text, p_n int default 3)
returns table (outcome_id bigint, match_id bigint, market text, name text, now_pct numeric, then_pct numeric, vals jsonb)
language sql stable security definer set search_path to 'public' as $$
  with p as (
    select o.id, m.id mid, m.home market, coalesce(o.player, o.label) nm, priv.fut_clean(h.days) days
      from matches m join outcomes o on o.match_id = m.id join fut_history h on h.ext = o.ext
     where m.source = 'futures' and m.status = 'open' and m.sport_key like p_sport || 'x:%'
       and split_part(m.sport_key, ':', 2) not in ('wins', 'mile') and o.active and o.label not in ('Over', 'Under')),
  q as (select p.*, jsonb_array_length(days) n from p),
  r as (select q.*, (days -> -1 ->> 1)::numeric now_pct, (days -> greatest(n - 31, 0) ->> 1)::numeric then_pct from q where n >= 8),
  top as (select * from r where greatest(now_pct, then_pct) >= 3 order by abs(now_pct - then_pct) desc, id limit least(greatest(p_n, 1), 10))
  select id, mid, market, nm, now_pct, then_pct,
         (select jsonb_agg(e -> 1 order by ord) from jsonb_array_elements(top.days) with ordinality t(e, ord) where ord > top.n - 31)
    from top order by abs(now_pct - then_pct) desc, id $$;

create or replace function public.fut_follow_watch()
returns table (player_id uuid, outcome_id bigint, ext text, name text, label text, threshold numeric, hilo boolean, daily boolean, base numeric, last_at timestamptz, lo numeric, hi numeric)
language sql stable security definer set search_path to 'public' as $$
  select f.player_id, f.outcome_id, f.ext, f.name, o.label, f.threshold, f.hilo, f.daily, f.base, f.last_at,
         (select min((e ->> 1)::numeric) from jsonb_array_elements(c.days) e where (e ->> 0)::int < (c.days -> -1 ->> 0)::int),
         (select max((e ->> 1)::numeric) from jsonb_array_elements(c.days) e where (e ->> 0)::int < (c.days -> -1 ->> 0)::int)
    from fut_follows f join outcomes o on o.id = f.outcome_id left join fut_history h on h.ext = f.ext
    left join lateral (select priv.fut_clean(h.days) days) c on true
   where o.result is null $$;

-- a game line's move over the last day: from the line 24 hours ago, or from 4 hours after it first opened if that is later;
-- a line that stood for under 15 minutes, or a lopsided price that isn't the main line, is never the starting point
create or replace function public.get_movers()
returns table (match_id bigint, home text, away text, commence_time timestamptz, market_key text, label text, from_point numeric, from_price numeric, to_point numeric, to_price numeric, changed_at timestamptz)
language sql stable security definer set search_path to 'public' as $$
  with k as (select lh.match_id, lh.market_key, lh.label, min(lh.at) f from line_history lh
               join matches m on m.id = lh.match_id where m.status = 'open' and m.commence_time > now() group by 1, 2, 3),
  x as (select k.*, cur.point tp, cur.price tpr, cur.at tat, base.point fp, base.price fpr
          from k
          cross join lateral (select point, price, at from line_history h where h.match_id=k.match_id and h.market_key=k.market_key and h.label=k.label order by at desc, id desc limit 1) cur
          cross join lateral (select z.point, z.price from (
                                select h.point, h.price, h.at, h.id, lead(h.at) over (order by h.at, h.id) nx from line_history h
                                 where h.match_id=k.match_id and h.market_key=k.market_key and h.label=k.label) z
                               where z.at <= greatest(now() - interval '24 hours', k.f + interval '4 hours')
                                 and coalesce(z.nx, now()) - z.at >= interval '15 minutes'
                                 and (k.market_key = 'h2h' or z.price between 1.6 and 2.6)
                               order by z.at desc, z.id desc limit 1) base
         where k.f <= now() - interval '4 hours' and (k.market_key = 'h2h' or cur.price between 1.6 and 2.6))
  select x.match_id, m.home, m.away, m.commence_time, x.market_key, x.label, x.fp, x.fpr, x.tp, x.tpr, x.tat
    from x join matches m on m.id = x.match_id
   where (x.fp is distinct from x.tp or x.fpr is distinct from x.tpr) and x.tat > now() - interval '24 hours'
   order by abs(coalesce(x.tp,0) - coalesce(x.fp,0)) desc, abs(1/x.tpr - 1/x.fpr) desc
   limit 40 $$;

create or replace function public.get_season(p_player uuid) returns json
language sql stable security definer set search_path to 'public' as $$
  with b as (select date_trunc('month', now() at time zone 'America/New_York') m0),
  months as (select (b.m0 - make_interval(months => k)) m, k from b, generate_series(0, 3) k),
  s as (select mo.k, mo.m, st.n, st.staked, st.profit
          from months mo left join lateral priv.stats(array[p_player], (mo.m at time zone 'America/New_York'), ((mo.m + interval '1 month') at time zone 'America/New_York')) st on true)
  select json_build_object(
    'month', to_char((select m0 from b), 'FMMonth'),
    'days_left', ((select m0 from b) + interval '1 month')::date - (now() at time zone 'America/New_York')::date,
    'min', 10,
    'start', (select starting_balance from players where id = p_player),
    'seasons', (select json_agg(json_build_object('k', s.k, 'month', to_char(s.m, 'Mon'), 'n', coalesce(s.n, 0), 'staked', coalesce(s.staked, 0), 'profit', coalesce(s.profit, 0)) order by s.k) from s)) $$;

create or replace function public.get_model_accuracy(p_days int default 60) returns json
language sql stable security definer set search_path to 'public' as $$
  with l as (select * from model_check_lines where played_at > now() - make_interval(days => greatest(1, least(p_days, 400)))),
  p as (select * from model_check_pairs where played_at > now() - make_interval(days => greatest(1, least(p_days, 400)))),
  g as (select sport, count(*) games from model_checks where played_at > now() - make_interval(days => greatest(1, least(p_days, 400))) group by sport),
  -- how often each kind of single line really hit, against what the model said
  r as (select sport, kind, avg(hit) / nullif(avg(model_p), 0) r from l group by 1, 2)
  select json_build_object(
    'days', p_days,
    'sports', coalesce((select json_agg(x order by x.games desc) from (
      select g.sport, g.games,
        (select count(*) from l where l.sport = g.sport) lines,
        (select round(avg(model_p), 4) from l where l.sport = g.sport) model_avg,
        (select round(avg(hit), 4) from l where l.sport = g.sport) hit_rate,
        (select round(avg((model_p - hit)^2), 4) from l where l.sport = g.sport and market_p is not null) brier_model,
        (select round(avg((market_p - hit)^2), 4) from l where l.sport = g.sport and market_p is not null) brier_market,
        (select count(*) from l where l.sport = g.sport and market_p is not null) with_market,
        (select round(avg(abs(model_p - market_p)), 4) from l where l.sport = g.sport and market_p is not null) gap_market,
        (select json_agg(b order by b.lo) from (select floor(model_p * 5) / 5 lo, count(*) n, round(avg(model_p), 4) model, round(avg(hit), 4) actual
           from l where l.sport = g.sport group by 1) b) bins,
        (select json_agg(k order by k.n desc) from (select kind, sum(n) n, round(sum(model_both) / nullif(sum(indep), 0), 3) model_lift,
           round(sum(actual_both) / nullif(sum(indep), 0), 3) actual_lift, round(sum(model_both), 1) expected, sum(actual_both) happened,
           round(sum(model_both) * coalesce((select r from r where r.sport = g.sport and r.kind = case when p.kind like '%+%' then split_part(p.kind, '+', 1) else 'prop' end), 1)
             * coalesce((select r from r where r.sport = g.sport and r.kind = case when p.kind like '%+%' then split_part(p.kind, '+', 2) else 'prop' end), 1), 1) fair
           from p where p.sport = g.sport group by kind) k) pairs
      from g) x), '[]'::json)) $$;

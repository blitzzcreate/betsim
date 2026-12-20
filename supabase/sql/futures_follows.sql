-- Futures charts, round 2: the Games tab's "on the move" card and following a pick for alerts.
-- fut_movers(sport): the picks whose chance (Kalshi's daily price, fut_history) moved most in 30 days.
-- fut_follows: a player's followed picks; the notify function (every 5 minutes) reads Kalshi's price for them and sends an
-- alert when the chance has moved by their threshold (2, 5 or 10 points) since the last alert, or hits a new season high or low,
-- at most once a day when they ask for that. Applied as migrations futures_movers_and_follows and fut_movers_faster.
create or replace function public.fut_movers(p_sport text, p_n int default 3)
returns table (outcome_id bigint, match_id bigint, market text, name text, now_pct numeric, then_pct numeric, vals jsonb)
language sql stable security definer set search_path to 'public' as $$
  with p as (
    select o.id, m.id mid, m.home market, coalesce(o.player, o.label) nm, h.days, jsonb_array_length(h.days) n
      from matches m join outcomes o on o.match_id = m.id join fut_history h on h.ext = o.ext
     where m.source = 'futures' and m.status = 'open' and m.sport_key like p_sport || 'x:%'
       and split_part(m.sport_key, ':', 2) not in ('wins', 'mile') and o.active and o.label not in ('Over', 'Under')),
  r as (select p.*, (days -> -1 ->> 1)::numeric now_pct, (days -> greatest(n - 31, 0) ->> 1)::numeric then_pct from p where n >= 8),
  top as (select * from r where greatest(now_pct, then_pct) >= 3 order by abs(now_pct - then_pct) desc, id limit least(greatest(p_n, 1), 10))
  select id, mid, market, nm, now_pct, then_pct,
         (select jsonb_agg(e -> 1 order by ord) from jsonb_array_elements(top.days) with ordinality t(e, ord) where ord > top.n - 31)
    from top order by abs(now_pct - then_pct) desc, id $$;
grant execute on function public.fut_movers(text, int) to anon, authenticated;

create table if not exists public.fut_follows (
  player_id uuid not null references public.players(id) on delete cascade,
  outcome_id bigint not null references public.outcomes(id) on delete cascade,
  ext text not null, name text not null,
  threshold numeric not null default 5 check (threshold in (2, 5, 10)),
  hilo boolean not null default true, daily boolean not null default true,
  base numeric, last_at timestamptz, created_at timestamptz not null default now(),
  primary key (player_id, outcome_id));
alter table public.fut_follows enable row level security;
revoke all on public.fut_follows from anon, authenticated;
-- fut_follow(player, outcome, threshold, hilo, daily), fut_unfollow(player, outcome), get_fut_follows(player): for the app.
-- fut_follow_watch(): for the notify function only (service role). Definitions as in the migration.

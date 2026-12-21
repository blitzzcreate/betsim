-- Engagement: a free daily call on the Game of the day (streaks), a monthly ranked season by return, and a weekly digest push.
-- Nothing here prices a bet. Calls cost no play money; the season rank and the digest are worked out from settled bets.

-- ===== free daily call on the Game of the day =====
create table if not exists public.daily_calls (
  player_id uuid not null references public.players(id) on delete cascade,
  day date not null,                       -- the Game of the day's day (US Eastern)
  match_id bigint not null references public.matches(id) on delete cascade,
  side text not null check (side in ('home', 'away')),
  at timestamptz not null default now(),
  primary key (player_id, day)
);
alter table public.daily_calls enable row level security;  -- read and written only through the functions below

-- make or change today's call; locked once the game starts
create or replace function public.make_call(p_player uuid, p_side text)
returns json language plpgsql security definer set search_path to 'public' as $$
declare d date := (now() at time zone 'America/New_York')::date; mid bigint; st timestamptz;
begin
  if p_side not in ('home', 'away') then raise exception 'Pick a team'; end if;
  if not exists (select 1 from players where id = p_player) then raise exception 'Player not found'; end if;
  select g.match_id, m.commence_time into mid, st from game_of_day g join matches m on m.id = g.match_id where g.day = d;
  if mid is null then return json_build_object('ok', false, 'reason', 'none'); end if;
  if st <= now() then return json_build_object('ok', false, 'reason', 'locked'); end if;
  insert into daily_calls (player_id, day, match_id, side) values (p_player, d, mid, p_side)
    on conflict (player_id, day) do update set side = excluded.side, match_id = excluded.match_id, at = now();
  return json_build_object('ok', true, 'side', p_side);
end $$;

-- graded calls: right or wrong from the final score (ties and games with no final score are left out)
create or replace function priv.graded_calls(p_player uuid)
returns table(day date, side text, won boolean, model_won boolean) language sql stable as $$
  select c.day, c.side, (m.home_score > m.away_score) = (c.side = 'home'),
         case when g.model_side is null then null else (m.home_score > m.away_score) = (g.model_side = 'home') end
    from public.daily_calls c join public.matches m on m.id = c.match_id
    left join public.game_of_day g on g.day = c.day and g.match_id = c.match_id
   where c.player_id = p_player and m.status <> 'open' and m.home_score is not null and m.away_score is not null and m.home_score <> m.away_score
$$;

create or replace function public.get_calls(p_player uuid)
returns json language plpgsql stable security definer set search_path to 'public' as $$
declare d date := (now() at time zone 'America/New_York')::date; today text; streak int := 0; best int := 0; run int := 0; r record; out json;
begin
  select side into today from daily_calls where player_id = p_player and day = d;
  for r in select won from priv.graded_calls(p_player) order by day loop
    run := case when r.won then run + 1 else 0 end; best := greatest(best, run);
  end loop;
  streak := run;
  select json_build_object('today', today, 'streak', streak, 'best', best,
           'w', count(*) filter (where won), 'l', count(*) filter (where not won),
           'yw', count(*) filter (where won and extract(year from day) = extract(year from d)), 'yl', count(*) filter (where not won and extract(year from day) = extract(year from d)),
           'mw', count(*) filter (where model_won and extract(year from day) = extract(year from d)), 'ml', count(*) filter (where not model_won and extract(year from day) = extract(year from d)),
           'last', (select json_build_object('day', g.day, 'won', g.won) from priv.graded_calls(p_player) g order by g.day desc limit 1))
    into out from priv.graded_calls(p_player);
  return out;
end $$;

-- ===== monthly ranked season: return on what was staked in settled bets this month (US Eastern) =====
create or replace function public.get_season(p_player uuid)
returns json language sql stable security definer set search_path to 'public' as $$
  with b as (select date_trunc('month', now() at time zone 'America/New_York') m0),
  months as (select (b.m0 - make_interval(months => k)) m, k from b, generate_series(0, 3) k),
  s as (select mo.k, mo.m, st.n, st.staked, st.profit
          from months mo left join lateral priv.stats(array[p_player], (mo.m at time zone 'America/New_York'), ((mo.m + interval '1 month') at time zone 'America/New_York')) st on true)
  select json_build_object(
    'month', to_char((select m0 from b), 'FMMonth'),
    'days_left', ((select m0 from b) + interval '1 month')::date - (now() at time zone 'America/New_York')::date,
    'min', 20,
    'seasons', (select json_agg(json_build_object('k', s.k, 'month', to_char(s.m, 'Mon'), 'n', coalesce(s.n, 0), 'staked', coalesce(s.staked, 0), 'profit', coalesce(s.profit, 0)) order by s.k) from s))
$$;

-- ===== weekly digest: Tuesdays 9 to 10 AM US Eastern, about the week before (Tuesday to Monday, the leaderboard's week) =====
create or replace function priv.digest_text(p_player uuid, p_from timestamptz, p_to timestamptz)
returns text language plpgsql stable set search_path to 'public' as $$
declare w int; l int; pl numeric; bt text; bw int; bl int; cn int; cb int; t text;
begin
  select count(*) filter (where status = 'won'), count(*) filter (where status = 'lost'), coalesce(sum(payout - stake), 0)
    into w, l, pl from priv.results() where player_id = p_player and settled_at >= p_from and settled_at < p_to;
  if w + l < 3 then return null; end if;
  t := 'You went ' || w || '–' || l || ', ' || case when pl >= 0 then '+$' else '−$' end || to_char(abs(pl), 'FM999999990.00') || '.';
  -- the bet type you did best on, by profit (at least 2 settled)
  select k, count(*) filter (where status = 'won'), count(*) filter (where status = 'lost') into bt, bw, bl
    from (select case when sel_player is not null then 'player props' when market_key = 'spreads' then 'spreads' when market_key = 'totals' then 'totals'
                      when market_key = 'h2h' then 'moneylines' when market_key = 'live' then 'live bets' else 'other bets' end k,
                 case when status = 'cashed' then case when payout >= stake then 'won' else 'lost' end else status end status, payout - stake p
            from bets where player_id = p_player and status in ('won', 'lost', 'cashed') and settled_at >= p_from and settled_at < p_to) q
   group by k having count(*) >= 2 and sum(p) > 0 order by sum(p) desc limit 1;
  if bt is not null then t := t || ' Best on ' || bt || ' (' || bw || '–' || bl || ').'; end if;
  -- beat the closing price: same rule as the app (the last line before the start)
  select count(*), count(*) filter (where case when b.market_key = 'h2h' then b.odds > h.price
                                              when b.market_key = 'spreads' then b.sel_point > h.point or (b.sel_point = h.point and b.odds > h.price)
                                              when b.sel_label = 'Over' then b.sel_point < h.point or (b.sel_point = h.point and b.odds > h.price)
                                              else b.sel_point > h.point or (b.sel_point = h.point and b.odds > h.price) end)
    into cn, cb
    from bets b join matches m on m.id = b.match_id
    join lateral (select point, price from line_history h where h.match_id = b.match_id and h.market_key = b.market_key and h.label = b.sel_label and h.at <= m.commence_time order by h.at desc limit 1) h on true
   where b.player_id = p_player and b.market_key in ('h2h', 'spreads', 'totals') and b.sel_player is null and b.settled_at >= p_from and b.settled_at < p_to
     and exists (select 1 from line_history h2 where h2.match_id = b.match_id and h2.market_key = b.market_key and h2.label = b.sel_label and h2.at <= b.created_at);
  if cn >= 3 then t := t || ' ' || cb || ' of ' || cn || ' beat the closing price.'; end if;
  return t;
end $$;

-- the existing scheduled notifications move to priv.due_base(); public.due_notifications() adds the digest to them
do $$ begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'priv' and p.proname = 'due_base') then
    alter function public.due_notifications() set schema priv;
    alter function priv.due_notifications() rename to due_base;
  end if;
end $$;

create or replace function public.due_notifications()
returns table(endpoint text, p256dh text, auth text, title text, body text)
language plpgsql security definer set search_path to 'public' as $$
declare et timestamp := now() at time zone 'America/New_York'; wk date; t0 timestamptz; t1 timestamptz;
begin
  return query select * from priv.due_base();
  if extract(isodow from et) <> 2 or extract(hour from et) <> 9 then return; end if;
  wk := et::date - 7; t0 := wk::timestamp at time zone 'America/New_York'; t1 := (wk + 7)::timestamp at time zone 'America/New_York';
  return query
  with who as (select distinct s.player_id from push_subs s where coalesce((s.live->>'digest')::boolean, true)
                  and not exists (select 1 from notif_log g where g.player_id = s.player_id and g.kind = 'digest' and g.ref = wk::text)),
  txt as (select w.player_id, priv.digest_text(w.player_id, t0, t1) body from who w),
  fresh as (insert into notif_log (player_id, kind, ref) select x.player_id, 'digest', wk::text from txt x where x.body is not null
              on conflict do nothing returning player_id)
  select s.endpoint, s.p256dh, s.auth, 'Your week in three numbers'::text, x.body
    from fresh f join txt x on x.player_id = f.player_id join push_subs s on s.player_id = f.player_id and coalesce((s.live->>'digest')::boolean, true);
end $$;
revoke all on function public.due_notifications() from public, anon, authenticated;
grant execute on function public.due_notifications() to service_role;
revoke all on function priv.due_base() from public, anon, authenticated;

-- save_push_sub keeps the digest switch with the other alert switches
create or replace function public.save_push_sub(p_player uuid, p_endpoint text, p_p256dh text, p_auth text, p_kickoff boolean, p_settled boolean, p_lines boolean, p_social boolean default true, p_live jsonb default null::jsonb)
returns void language plpgsql security definer set search_path to 'public' as $$
declare lv jsonb; any_live boolean;
begin
  if not exists (select 1 from players where id = p_player) then raise exception 'Player not found'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then raise exception 'Bad subscription'; end if;
  lv := jsonb_build_object('lead', coalesce((p_live->>'lead')::boolean, true), 'close', coalesce((p_live->>'close')::boolean, true),
    'prop', coalesce((p_live->>'prop')::boolean, true), 'last', coalesce((p_live->>'last')::boolean, true), 'out', coalesce((p_live->>'out')::boolean, true),
    'inj', coalesce((p_live->>'inj')::boolean, true), 'ach', coalesce((p_live->>'ach')::boolean, true),
    'chance', coalesce((p_live->>'chance')::boolean, true), 'digest', coalesce((p_live->>'digest')::boolean, true));
  if p_live ? 'futures' then lv := lv || jsonb_build_object('futures', coalesce((p_live->>'futures')::boolean, true)); end if;
  if p_live is null then lv := coalesce((select live from push_subs where endpoint = p_endpoint), lv); end if;
  any_live := p_live is not null and exists (select 1 from jsonb_each_text(lv) e where e.value = 'true');
  if not (p_kickoff or p_settled or p_lines or p_social or any_live) then delete from push_subs where endpoint = p_endpoint; return; end if;
  insert into push_subs (endpoint, player_id, p256dh, auth, kickoff, settled, lines, social, live)
    values (p_endpoint, p_player, p_p256dh, p_auth, p_kickoff, p_settled, p_lines, p_social, lv)
    on conflict (endpoint) do update set player_id = excluded.player_id, p256dh = excluded.p256dh, auth = excluded.auth,
      kickoff = excluded.kickoff, settled = excluded.settled, lines = excluded.lines, social = excluded.social, live = excluded.live;
end $$;

-- Achievement alerts: a push when a player unlocks an achievement. The rules match the app's achList() and are worked out
-- from the player's own bets, parlays, balance, limits and the recorded closing line. The switch is the "ach" key of push_subs.live.
alter table public.push_subs alter column live set default '{"lead":true,"close":true,"prop":true,"last":true,"out":true,"inj":true,"ach":true}'::jsonb;

-- Achievements already seen for each player, so each one is sent once. '_seed' marks a player whose existing achievements were recorded quietly.
create table if not exists public.achievement_marks (
  player_id uuid not null references public.players(id) on delete cascade,
  key text not null,
  at timestamptz not null default now(),
  primary key (player_id, key)
);
alter table public.achievement_marks enable row level security;

-- The achievements a player has earned right now.
create or replace function priv.ach_now(p uuid)
returns text[] language sql stable security definer set search_path to 'public' as $$
  with s as (select b.*, m.sport, m.home, m.away, m.home_score, m.away_score from bets b join matches m on m.id = b.match_id where b.player_id = p),
  pa as (select x.*, (select count(*) from parlay_legs l where l.parlay_id = x.id) as nlegs from parlays x where x.player_id = p),
  lg as (select l.market_key, m.sport from parlay_legs l join pa on pa.id = l.parlay_id join matches m on m.id = l.match_id),
  allb as (select status, odds, settled_at, created_at from s union all select status, odds, settled_at, created_at from pa),
  st as (select status, sum(case when status = 'won' then 0 else 1 end) over (order by settled_at, created_at) as g
           from allb where status in ('won','lost') and settled_at is not null),
  streak as (select coalesce(max(c), 0) as best from (select count(*) filter (where status = 'won') as c from st group by g) z),
  cl as (select b.odds, b.market_key, b.sel_label, b.sel_point, h.point as cp, h.price as cpr
           from bets b join matches m on m.id = b.match_id
           join lateral (select point, price from line_history h where h.match_id = b.match_id and h.market_key = b.market_key and h.label = b.sel_label
                          and h.at <= m.commence_time order by h.at desc limit 1) h on true
          where b.player_id = p and b.market_key in ('h2h','spreads','totals') and b.sel_player is null and m.commence_time <= now()
            and exists (select 1 from line_history h2 where h2.match_id = b.match_id and h2.market_key = b.market_key and h2.label = b.sel_label and h2.at <= b.created_at)),
  clv as (select case when market_key = 'h2h' then 0 when market_key = 'spreads' then sel_point - cp when sel_label = 'Over' then cp - sel_point else sel_point - cp end as d,
                 odds - cpr as dp from cl),
  pl as (select balance, coalesce(starting_balance, 100) as start from players where id = p),
  n as (select
    (select count(*) from allb) as bets,
    (select count(*) from allb where status = 'won') as wins,
    (select count(*) from pa) as parlays,
    (select count(*) from pa where status = 'won' and nlegs >= 3) as parlay3,
    (select count(*) from allb where status = 'won' and odds >= 5) as long,
    (select count(*) from s where status = 'won' and market_key = 'h2h' and odds >= 2) as dog,
    (select best from streak) as streak,
    (select count(*) from s where status = 'won' and sel_player is not null) as props,
    (select count(*) from s where market_key = 'live') + (select count(*) from lg where market_key = 'live') as live,
    (select count(*) from s where market_key = 'outrights') + (select count(*) from lg where market_key = 'outrights') as fut,
    (select count(*) from allb where status = 'cashed') as cashed,
    (select count(distinct sport) from (select sport from s union all select sport from lg) z where sport is not null) as sports,
    (select count(*) from s where status = 'won' and home_score is not null and away_score is not null and sel_point is not null and
       case when market_key = 'spreads' then (case when sel_label = home then home_score - away_score else away_score - home_score end) + sel_point
            when market_key = 'totals' and sel_label = 'Over' then home_score + away_score - sel_point
            when market_key = 'totals' and sel_label = 'Under' then sel_point - home_score - away_score end = 0.5) as hair,
    (select count(*) from clv where d > 0 or (d = 0 and dp >= 0.005)) as sharp,
    exists (select 1 from player_limits l where l.player_id = p and (l.daily_limit is not null or l.max_bet is not null or l.max_legs is not null)) as limits,
    (select balance >= start * 1.25 from pl) as green, (select balance >= start * 2 from pl) as dbl)
  select array_remove(array[
    case when bets >= 1 then 'first' end, case when wins >= 1 then 'win' end, case when parlays >= 1 then 'parlay' end,
    case when parlay3 >= 1 then 'parlay3' end, case when long >= 1 then 'long' end, case when dog >= 5 then 'dog' end,
    case when streak >= 5 then 'heat' end, case when streak >= 10 then 'fire' end, case when props >= 10 then 'props' end,
    case when live >= 1 then 'live' end, case when fut >= 1 then 'fut' end, case when cashed >= 1 then 'cash' end,
    case when sports >= 4 then 'sports' end, case when bets >= 25 then 'reg' end, case when bets >= 100 then 'vet' end,
    case when green then 'green' end, case when dbl then 'double' end, case when hair >= 1 then 'hair' end,
    case when sharp >= 10 then 'sharp' end, case when limits then 'limits' end], null) from n $$;

-- For the notify function: new achievements for every player with achievement alerts on. The first look at a player records what
-- they already have without sending anything. Service role only.
create or replace function public.ach_due()
returns json language plpgsql security definer set search_path to 'public' as $$
declare r record; got text[]; fresh text[]; seeded boolean; out jsonb := '[]'::jsonb;
begin
  for r in select distinct player_id from push_subs where coalesce((live->>'ach')::boolean, true) loop
    got := priv.ach_now(r.player_id);
    seeded := exists (select 1 from achievement_marks where player_id = r.player_id and key = '_seed');
    select coalesce(array_agg(k), '{}') into fresh from unnest(got) k
      where not exists (select 1 from achievement_marks a where a.player_id = r.player_id and a.key = k);
    insert into achievement_marks (player_id, key) select r.player_id, k from unnest(fresh || (case when seeded then '{}'::text[] else array['_seed'] end)) k
      on conflict do nothing;
    if seeded and cardinality(fresh) > 0 then out := out || jsonb_build_object('player_id', r.player_id, 'keys', to_jsonb(fresh)); end if;
  end loop;
  return out;
end $$;

-- Starting over clears achievements too, so they can be earned (and sent) again.
create or replace function public.start_over(p_player uuid, p_amount numeric)
returns players language plpgsql security definer set search_path to 'public' as $$
declare r players; amt numeric := round(p_amount, 2);
begin
  if amt is null or amt < 1 or amt > 1000000 then
    raise exception 'Starting amount must be between $1 and $1,000,000';
  end if;
  delete from bets where player_id = p_player;
  delete from parlays where player_id = p_player;
  delete from achievement_marks where player_id = p_player and key <> '_seed';
  update players set balance = amt, starting_balance = amt, onboarded = true where id = p_player returning * into r;
  if r.id is null then raise exception 'Player not found'; end if;
  return r;
end $$;

create or replace function public.save_push_sub(p_player uuid, p_endpoint text, p_p256dh text, p_auth text, p_kickoff boolean, p_settled boolean,
  p_lines boolean, p_social boolean default true, p_live jsonb default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare lv jsonb; any_live boolean;
begin
  if not exists (select 1 from players where id = p_player) then raise exception 'Player not found'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then raise exception 'Bad subscription'; end if;
  lv := jsonb_build_object('lead', coalesce((p_live->>'lead')::boolean, true), 'close', coalesce((p_live->>'close')::boolean, true),
    'prop', coalesce((p_live->>'prop')::boolean, true), 'last', coalesce((p_live->>'last')::boolean, true), 'out', coalesce((p_live->>'out')::boolean, true),
    'inj', coalesce((p_live->>'inj')::boolean, true), 'ach', coalesce((p_live->>'ach')::boolean, true));
  if p_live is null then lv := coalesce((select live from push_subs where endpoint = p_endpoint), lv); end if;
  any_live := p_live is not null and exists (select 1 from jsonb_each_text(lv) e where e.value = 'true');
  if not (p_kickoff or p_settled or p_lines or p_social or any_live) then delete from push_subs where endpoint = p_endpoint; return; end if;
  insert into push_subs (endpoint, player_id, p256dh, auth, kickoff, settled, lines, social, live)
    values (p_endpoint, p_player, p_p256dh, p_auth, p_kickoff, p_settled, p_lines, p_social, lv)
    on conflict (endpoint) do update set player_id = excluded.player_id, p256dh = excluded.p256dh, auth = excluded.auth,
      kickoff = excluded.kickoff, settled = excluded.settled, lines = excluded.lines, social = excluded.social, live = excluded.live;
end $$;

revoke all on function priv.ach_now(uuid) from public, anon, authenticated;
revoke all on function public.ach_due() from public, anon, authenticated;
grant execute on function priv.ach_now(uuid), public.ach_due() to service_role;

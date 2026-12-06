-- Live alerts: per-device switches, a memory of each open bet's last live status, and helpers for the notify function.
alter table public.push_subs add column if not exists live jsonb not null
  default '{"lead":true,"close":true,"prop":true,"last":true,"out":true}'::jsonb;

create table if not exists public.live_marks (
  kind text not null, bet_id bigint not null, leg bigint not null default 0,
  player_id uuid not null references public.players(id) on delete cascade,
  state text, flags text[] not null default '{}', alert_at timestamptz, seen_at timestamptz not null default now(),
  primary key (kind, bet_id, leg)
);
alter table public.live_marks enable row level security;

drop function if exists public.save_push_sub(uuid, text, text, text, boolean, boolean, boolean, boolean);
create or replace function public.save_push_sub(p_player uuid, p_endpoint text, p_p256dh text, p_auth text, p_kickoff boolean, p_settled boolean,
  p_lines boolean, p_social boolean default true, p_live jsonb default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare lv jsonb; any_live boolean;
begin
  if not exists (select 1 from players where id = p_player) then raise exception 'Player not found'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then raise exception 'Bad subscription'; end if;
  lv := jsonb_build_object('lead', coalesce((p_live->>'lead')::boolean, true), 'close', coalesce((p_live->>'close')::boolean, true),
    'prop', coalesce((p_live->>'prop')::boolean, true), 'last', coalesce((p_live->>'last')::boolean, true), 'out', coalesce((p_live->>'out')::boolean, true));
  if p_live is null then lv := coalesce((select live from push_subs where endpoint = p_endpoint), lv); end if;
  any_live := p_live is not null and exists (select 1 from jsonb_each_text(lv) e where e.value = 'true');
  if not (p_kickoff or p_settled or p_lines or p_social or any_live) then delete from push_subs where endpoint = p_endpoint; return; end if;
  insert into push_subs (endpoint, player_id, p256dh, auth, kickoff, settled, lines, social, live)
    values (p_endpoint, p_player, p_p256dh, p_auth, p_kickoff, p_settled, p_lines, p_social, lv)
    on conflict (endpoint) do update set player_id = excluded.player_id, p256dh = excluded.p256dh, auth = excluded.auth,
      kickoff = excluded.kickoff, settled = excluded.settled, lines = excluded.lines, social = excluded.social, live = excluded.live;
end $$;

create or replace function public.get_push_prefs(p_player uuid, p_endpoint text)
returns json language sql stable security definer set search_path to 'public' as $$
  select json_build_object('kickoff', kickoff, 'settled', settled, 'lines', lines, 'social', social, 'live', live)
    from push_subs where endpoint = p_endpoint and player_id = p_player $$;

-- Open bets whose game has kicked off, for players who have at least one live alert switched on. Service role only.
create or replace function public.live_watch()
returns json language sql stable security definer set search_path to 'public' as $$
  with pl as (select distinct player_id from push_subs s where exists (select 1 from jsonb_each_text(s.live) e where e.value = 'true')),
  leg as (
    select 'single'::text as kind, b.id as bet_id, 0::bigint as leg, b.player_id, b.stake, b.odds, b.market_key, b.sel_label, b.sel_player, b.sel_point, 'pending'::text as status,
           m.home, m.away, m.commence_time, m.status as mstatus
      from bets b join matches m on m.id = b.match_id join pl on pl.player_id = b.player_id
     where b.status = 'pending' and b.outcome_id is not null and b.market_key <> 'outrights'
    union all
    select 'parlay', p.id, l.id, p.player_id, p.stake, p.odds, l.market_key, l.sel_label, l.sel_player, l.sel_point, l.status, m.home, m.away, m.commence_time, m.status
      from parlays p join parlay_legs l on l.parlay_id = p.id join matches m on m.id = l.match_id join pl on pl.player_id = p.player_id
     where p.status = 'pending'
  ), act as (
    select kind, bet_id from leg where commence_time <= now() and commence_time > now() - interval '8 hours' and mstatus = 'open' group by 1, 2
  )
  select coalesce(json_agg(x), '[]'::json) from (
    select l.kind, l.bet_id, min(l.player_id::text) as player_id, min(l.stake) as stake, min(l.odds) as odds,
           json_agg(json_build_object('leg', l.leg, 'market_key', l.market_key, 'sel_label', l.sel_label, 'sel_player', l.sel_player, 'sel_point', l.sel_point,
             'status', l.status, 'home', l.home, 'away', l.away, 'commence_time', l.commence_time) order by l.commence_time, l.leg) as legs,
           (select coalesce(json_agg(json_build_object('leg', k.leg, 'state', k.state, 'flags', k.flags, 'alert_at', k.alert_at)), '[]'::json)
              from live_marks k where k.kind = l.kind and k.bet_id = l.bet_id) as marks
      from leg l join act a on a.kind = l.kind and a.bet_id = l.bet_id group by l.kind, l.bet_id) x $$;

create or replace function public.live_commit(p_marks jsonb)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  insert into live_marks (kind, bet_id, leg, player_id, state, flags, alert_at, seen_at)
    select x->>'kind', (x->>'bet_id')::bigint, (x->>'leg')::bigint, (x->>'player_id')::uuid, x->>'state',
           coalesce(array(select jsonb_array_elements_text(x->'flags')), '{}'), nullif(x->>'alert_at', '')::timestamptz, now()
      from jsonb_array_elements(p_marks) x
     where exists (select 1 from players where id = (x->>'player_id')::uuid)
    on conflict (kind, bet_id, leg) do update set state = excluded.state, flags = excluded.flags, alert_at = excluded.alert_at, seen_at = now();
  delete from live_marks where seen_at < now() - interval '2 days';
end $$;

create or replace function public.live_subs(p_players uuid[])
returns table (player_id uuid, endpoint text, p256dh text, auth text, live jsonb)
language sql stable security definer set search_path to 'public' as $$
  select player_id, endpoint, p256dh, auth, live from push_subs where player_id = any(p_players) $$;

revoke all on function public.live_watch() from public, anon, authenticated;
revoke all on function public.live_commit(jsonb) from public, anon, authenticated;
revoke all on function public.live_subs(uuid[]) from public, anon, authenticated;
grant execute on function public.live_watch(), public.live_commit(jsonb), public.live_subs(uuid[]) to service_role;
grant execute on function public.save_push_sub(uuid, text, text, text, boolean, boolean, boolean, boolean, jsonb) to anon, authenticated, service_role;

-- Every notification type starts on.
alter table public.push_subs alter column lines set default true;

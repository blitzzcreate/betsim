-- Injury alerts: a push when a player someone has an open prop bet on is ruled out, downgraded or cleared before kickoff.
-- Statuses come from ESPN's free roster feed (read by the notify function). The switch is the "inj" key of push_subs.live.
alter table public.push_subs alter column live set default '{"lead":true,"close":true,"prop":true,"last":true,"out":true,"inj":true}'::jsonb;

-- The last injury status seen for each player's open bet on an athlete, so only changes are sent.
create table if not exists public.injury_marks (
  player_id uuid not null references public.players(id) on delete cascade,
  match_id bigint not null, athlete text not null, status text not null default '',
  seen_at timestamptz not null default now(),
  primary key (player_id, match_id, athlete)
);
alter table public.injury_marks enable row level security;

create or replace function public.save_push_sub(p_player uuid, p_endpoint text, p_p256dh text, p_auth text, p_kickoff boolean, p_settled boolean,
  p_lines boolean, p_social boolean default true, p_live jsonb default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare lv jsonb; any_live boolean;
begin
  if not exists (select 1 from players where id = p_player) then raise exception 'Player not found'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then raise exception 'Bad subscription'; end if;
  lv := jsonb_build_object('lead', coalesce((p_live->>'lead')::boolean, true), 'close', coalesce((p_live->>'close')::boolean, true),
    'prop', coalesce((p_live->>'prop')::boolean, true), 'last', coalesce((p_live->>'last')::boolean, true), 'out', coalesce((p_live->>'out')::boolean, true),
    'inj', coalesce((p_live->>'inj')::boolean, true));
  if p_live is null then lv := coalesce((select live from push_subs where endpoint = p_endpoint), lv); end if;
  any_live := p_live is not null and exists (select 1 from jsonb_each_text(lv) e where e.value = 'true');
  if not (p_kickoff or p_settled or p_lines or p_social or any_live) then delete from push_subs where endpoint = p_endpoint; return; end if;
  insert into push_subs (endpoint, player_id, p256dh, auth, kickoff, settled, lines, social, live)
    values (p_endpoint, p_player, p_p256dh, p_auth, p_kickoff, p_settled, p_lines, p_social, lv)
    on conflict (endpoint) do update set player_id = excluded.player_id, p256dh = excluded.p256dh, auth = excluded.auth,
      kickoff = excluded.kickoff, settled = excluded.settled, lines = excluded.lines, social = excluded.social, live = excluded.live;
end $$;

-- Open player-prop bets on games that have not kicked off, for players with injury alerts on, with the status last seen. Service role only.
create or replace function public.injury_watch()
returns json language sql stable security definer set search_path to 'public' as $$
  with pl as (select distinct player_id from push_subs s where coalesce((s.live->>'inj')::boolean, true)),
  leg as (
    select b.player_id, b.match_id, b.sel_player from bets b join pl on pl.player_id = b.player_id
     where b.status = 'pending' and b.sel_player is not null and b.market_key like 'player\_%'
    union all
    select p.player_id, l.match_id, l.sel_player from parlays p join parlay_legs l on l.parlay_id = p.id join pl on pl.player_id = p.player_id
     where p.status = 'pending' and l.status = 'pending' and l.sel_player is not null and l.market_key like 'player\_%'
  )
  select coalesce(json_agg(x), '[]'::json) from (
    select g.player_id, g.match_id, g.sel_player as athlete, count(*) as n, m.home, m.away, m.commence_time,
           (select k.status from injury_marks k where k.player_id = g.player_id and k.match_id = g.match_id
              and k.athlete = lower(regexp_replace(g.sel_player, '[^A-Za-z]', '', 'g'))) as mark
      from leg g join matches m on m.id = g.match_id
     where m.status = 'open' and m.commence_time > now() and m.commence_time < now() + interval '8 days'
     group by g.player_id, g.match_id, g.sel_player, m.home, m.away, m.commence_time) x $$;

create or replace function public.injury_commit(p_marks jsonb)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  insert into injury_marks (player_id, match_id, athlete, status, seen_at)
    select (x->>'player_id')::uuid, (x->>'match_id')::bigint, lower(regexp_replace(x->>'athlete', '[^A-Za-z]', '', 'g')), coalesce(x->>'status', ''), now()
      from jsonb_array_elements(p_marks) x
     where exists (select 1 from players where id = (x->>'player_id')::uuid)
    on conflict (player_id, match_id, athlete) do update set status = excluded.status, seen_at = now();
  delete from injury_marks where seen_at < now() - interval '2 days';
end $$;

revoke all on function public.injury_watch() from public, anon, authenticated;
revoke all on function public.injury_commit(jsonb) from public, anon, authenticated;
grant execute on function public.injury_watch(), public.injury_commit(jsonb) to service_role;

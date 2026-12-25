-- Players who are out (migration out_players). ESPN's injury list is kept in player_status by the "injuries" function.
--  * No bet can be placed on a player listed out for the game: a trigger on bets and parlay_legs, so every way of betting is covered.
--    "Out" is about the next game, so it counts for games within 24 hours (NFL: 5 days); a long-term list counts for any game.
--  * Doubtful players can be bet on; the app warns.
--  * A player who never plays is a refund. If the bet was cashed out for less than its stake, the rest is paid back too (refund_dnp,
--    called by the graders before the results are saved) and the bet becomes a refund.
create table if not exists public.player_status (sport_key text not null, team text not null, name_key text not null, name text not null, status text not null check (status in ('out', 'ir', 'doubtful')), at timestamptz not null default now(), primary key (sport_key, team, name_key));
create index if not exists player_status_name on public.player_status (sport_key, name_key);
alter table public.player_status enable row level security;
revoke all on public.player_status from public, anon, authenticated;
grant all on public.player_status to service_role;

create or replace function public.set_player_status(p_sport text, p_rows jsonb) returns void language sql security definer set search_path to 'public' as $$
  delete from player_status s where s.sport_key = p_sport and not exists (select 1 from jsonb_to_recordset(p_rows) as r(team text, name_key text) where r.team = s.team and r.name_key = s.name_key);
  insert into player_status (sport_key, team, name_key, name, status) select p_sport, team, name_key, name, status from jsonb_to_recordset(p_rows) as r(team text, name_key text, name text, status text)
    on conflict (sport_key, team, name_key) do update set status = excluded.status, name = excluded.name, at = now() $$;
revoke all on function public.set_player_status(text, jsonb) from public, anon, authenticated;
grant execute on function public.set_player_status(text, jsonb) to service_role;

-- names compared without accents, suffixes or punctuation (the same rule as pnorm() in the app)
create or replace function priv.name_key(p text) returns text language sql immutable set search_path to 'public' as $$
  select regexp_replace(regexp_replace(lower(regexp_replace(normalize(coalesce(p, ''), NFD), '[\u0300-\u036f]', '', 'g')), '\y(jr|sr|ii|iii|iv|v)\y\.?', '', 'g'), '[^a-z]', '', 'g') $$;
-- ESPN and the odds feed name some cities differently ("LA Clippers"): professional teams also match on the nickname
create or replace function priv.same_team(a text, b text, p_sport text) returns boolean language sql immutable set search_path to 'public' as $$
  select priv.name_key(a) = priv.name_key(b) or (p_sport not like '%ncaa%' and lower(regexp_replace(a, '^.* ', '')) = lower(regexp_replace(b, '^.* ', ''))) $$;
-- each listed player's upcoming (or running) games, and whether a bet on them is refused
create or replace function priv.listed(p_match bigint default null) returns table(match_id bigint, name_key text, name text, status text, blocked boolean) language sql stable set search_path to 'public' as $$
  select m.id, s.name_key, s.name, s.status, s.status = 'ir' or (s.status = 'out' and m.commence_time < now() + case when m.sport_key = 'americanfootball_nfl' then interval '5 days' else interval '24 hours' end)
    from matches m join player_status s on s.sport_key = m.sport_key and (priv.same_team(s.team, m.home, m.sport_key) or priv.same_team(s.team, m.away, m.sport_key))
   where m.source = 'odds_api' and m.status = 'open' and m.commence_time > now() - interval '6 hours' and m.commence_time < now() + interval '7 days' and (p_match is null or m.id = p_match) $$;

create or replace function public.get_player_status() returns json language sql stable security definer set search_path to 'public' as $$
  select coalesce(json_agg(json_build_array(match_id, name_key, status, blocked)), '[]'::json) from priv.listed() where blocked or status = 'doubtful' $$;
revoke all on function public.get_player_status() from public;
grant execute on function public.get_player_status() to anon, authenticated, service_role;

create or replace function priv.check_out() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare who text;
begin
  -- the two halves of a partly cashed-out bet are not new bets
  if new.outcome_id is null or coalesce(current_setting('betsim.split', true), '') = '1' or (tg_table_name = 'bets' and new.status <> 'pending') then return new; end if;
  select l.name into who from outcomes o join priv.listed(o.match_id) l on l.blocked and l.name_key = priv.name_key(o.player) where o.id = new.outcome_id and o.player is not null limit 1;
  if who is not null then raise exception '% is listed as out, so there are no bets on them', who; end if;
  return new;
end $$;
drop trigger if exists bets_out on public.bets;
create trigger bets_out before insert on public.bets for each row execute function priv.check_out();
drop trigger if exists legs_out on public.parlay_legs;
create trigger legs_out before insert on public.parlay_legs for each row execute function priv.check_out();

create or replace function public.refund_dnp(p_outcomes bigint[]) returns integer language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  with b as (update bets x set status = 'void', payout = x.stake from (select id, payout was from bets where outcome_id = any(p_outcomes) and status = 'cashed' and payout < stake for update) o where x.id = o.id returning x.player_id, x.stake - o.was more),
  p as (update parlays x set status = 'void', payout = x.stake from (select q.id, q.payout was from parlays q where q.status = 'cashed' and q.payout < q.stake and exists (select 1 from parlay_legs l where l.parlay_id = q.id and l.outcome_id = any(p_outcomes))
              and not exists (select 1 from parlay_legs l left join outcomes o on o.id = l.outcome_id where l.parlay_id = q.id and not coalesce(l.outcome_id = any(p_outcomes), false) and coalesce(o.result, '') <> 'void') for update) o where x.id = o.id returning x.player_id, x.stake - o.was more),
  a as (select player_id, sum(more) more from (select * from b union all select * from p) z group by 1),
  c as (update players pl set balance = pl.balance + a.more from a where a.player_id = pl.id returning 1)
  select (select count(*) from b) + (select count(*) from p) + 0 * (select count(*) from c) into n;
  return n;
end $$;
revoke all on function public.refund_dnp(bigint[]) from public, anon, authenticated;
grant execute on function public.refund_dnp(bigint[]) to service_role;

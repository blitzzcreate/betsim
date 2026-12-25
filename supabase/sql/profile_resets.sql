-- Resets show on the profile (migration profile_resets). start_over() deletes every bet, so it now leaves a row here first, with the record
-- that was wiped. Choosing a starting amount before the first bet is not a reset. Earlier resets were added by hand from what they left behind
-- (approx: only known to be before that time).
create table if not exists public.resets (id bigint generated always as identity primary key, player_id uuid not null references public.players(id) on delete cascade, at timestamptz not null default now(),
  approx boolean not null default false, bets int, w int, l int, ties int, start numeric, ret numeric);
create index if not exists resets_player on public.resets (player_id, at);
alter table public.resets enable row level security;
revoke all on public.resets from public, anon, authenticated;
grant all on public.resets to service_role;

create or replace function public.start_over(p_player uuid, p_amount numeric) returns players language plpgsql security definer set search_path to 'public' as $function$
declare r players; amt numeric := round(p_amount, 2);
begin
  if amt is null or amt < 1 or amt > 1000000 then
    raise exception 'Starting amount must be between $1 and $1,000,000';
  end if;
  perform 1 from players where id = p_player for update; -- a double tap counts once
  insert into resets (player_id, bets, w, l, ties, start, ret)
    select p.id, b.n, coalesce(s.w, 0), coalesce(s.l, 0), coalesce(s.n - s.w - s.l, 0), p.starting_balance, round(100 * coalesce(s.profit, 0) / nullif(p.starting_balance, 0), 1)
      from players p cross join lateral (select (select count(*) from bets where player_id = p.id) + (select count(*) from parlays where player_id = p.id) n) b
      left join priv.stats(array[p_player], '-infinity', 'infinity') s on s.player_id = p.id where p.id = p_player and b.n > 0;
  delete from bets where player_id = p_player;
  delete from parlays where player_id = p_player;
  delete from achievement_marks where player_id = p_player and key <> '_seed';
  update players set balance = amt, starting_balance = amt, onboarded = true where id = p_player returning * into r;
  if r.id is null then raise exception 'Player not found'; end if;
  return r;
end $function$;

-- the profile: how many, and when the last one was (shown to everyone who can open the profile)
do $do$
declare d text := pg_get_functiondef('public.get_profile'::regproc); a text := $q$'n', w + l + ti,$q$;
begin
  if (length(d) - length(replace(d, a, ''))) <> length(a) then raise exception 'get_profile changed'; end if;
  execute replace(d, a, a || $q$ 'resets', (select json_build_object('n', count(*), 'at', max(x.at), 'approx', (array_agg(x.approx order by x.at desc))[1]) from resets x where x.player_id = t having count(*) > 0),$q$);
end $do$;

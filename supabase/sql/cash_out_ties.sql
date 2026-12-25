-- A cash out is a tie (migration cash_out_ties). Records are won–lost–tied and a win rate counts only won and lost bets, so past cash outs
-- change too: every record is worked out from the bets. Profit, return, rank and the belt are not affected.
-- priv.stats keeps n = every settled bet, so ties are n - w - l wherever a function returns only w, l and n (the leaderboard).
create or replace function priv.results() returns table(player_id uuid, settled_at timestamptz, stake numeric, payout numeric, status text) language sql stable as $function$
  select player_id, coalesce(settled_at, created_at), stake, payout, case when status = 'cashed' then 'tie' else status end from public.bets where status in ('won','lost','cashed')
  union all
  select player_id, coalesce(settled_at, created_at), stake, payout, case when status = 'cashed' then 'tie' else status end from public.parlays where status in ('won','lost','cashed')
$function$;

-- the rest are small edits to the functions that show a record; each old text must be there exactly once
do $do$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    ['public.get_friends', $q$'l', coalesce(s.l,0), 'profit'$q$, $q$'l', coalesce(s.l,0), 't', coalesce(s.n - s.w - s.l,0), 'profit'$q$],
    ['public.get_discover', $q$count(*) filter (where status = 'lost') l, sum(payout - stake) profit$q$, $q$count(*) filter (where status = 'lost') l, count(*) filter (where status = 'tie') t, sum(payout - stake) profit$q$],
    ['public.get_discover', $q$'w', t.w, 'l', t.l,$q$, $q$'w', t.w, 'l', t.l, 't', t.t,$q$],
    ['public.get_discover', $q$count(*) filter (where status = 'lost') l from priv.results() z$q$, $q$count(*) filter (where status = 'lost') l, count(*) filter (where status = 'tie') t from priv.results() z$q$],
    ['public.get_discover', $q$rec as (select v.nm, v.me, r.w, r.l from wk$q$, $q$rec as (select v.nm, v.me, r.w, r.l, r.t from wk$q$],
    ['public.get_discover', $q$'w', w, 'l', l) from rec$q$, $q$'w', w, 'l', l, 't', t) from rec$q$],
    ['public.get_profile', $q$pl players; w int; l int;$q$, $q$pl players; w int; l int; ti int;$q$],
    ['public.get_profile', $q$count(*) filter (where r.status = 'lost'), coalesce(sum(r.payout - r.stake), 0) into w, l, profit$q$, $q$count(*) filter (where r.status = 'lost'), count(*) filter (where r.status = 'tie'), coalesce(sum(r.payout - r.stake), 0) into w, l, ti, profit$q$],
    ['public.get_profile', $q$'n', w + l,$q$, $q$'n', w + l + ti,$q$],
    ['public.get_profile', $q$from priv.results() r where r.player_id = t) q where q.status = 'won'$q$, $q$from priv.results() r where r.player_id = t and r.status <> 'tie') q where q.status = 'won'$q$],
    ['public.get_profile', $q$if w + l >= 25$q$, $q$if w + l + ti >= 25$q$],
    ['public.get_profile', $q$if w + l >= 10$q$, $q$if w + l + ti >= 10$q$],
    ['public.get_profile', $q$jsonb_build_object('w', w, 'l', l,$q$, $q$jsonb_build_object('w', w, 'l', l, 't', ti,$q$],
    ['priv.digest_text', $q$declare w int; l int;$q$, $q$declare w int; l int; ti int; bti int;$q$],
    ['priv.digest_text', $q$count(*) filter (where status = 'lost'), coalesce(sum(payout - stake), 0)$q$, $q$count(*) filter (where status = 'lost'), count(*) filter (where status = 'tie'), coalesce(sum(payout - stake), 0)$q$],
    ['priv.digest_text', $q$into w, l, pl from$q$, $q$into w, l, ti, pl from$q$],
    ['priv.digest_text', $q$if w + l < 3$q$, $q$if w + l + ti < 3$q$],
    ['priv.digest_text', $q$'You went ' || w || '–' || l || ', '$q$, $q$'You went ' || w || '–' || l || case when ti > 0 then '–' || ti else '' end || ', '$q$],
    ['priv.digest_text', $q$count(*) filter (where status = 'lost') into bt, bw, bl$q$, $q$count(*) filter (where status = 'lost'), count(*) filter (where status = 'tie') into bt, bw, bl, bti$q$],
    ['priv.digest_text', $q$case when status = 'cashed' then case when payout >= stake then 'won' else 'lost' end else status end status$q$, $q$case when status = 'cashed' then 'tie' else status end status$q$],
    ['priv.digest_text', $q$|| bw || '–' || bl || ').'$q$, $q$|| bw || '–' || bl || case when bti > 0 then '–' || bti else '' end || ').'$q$]
  ] loop
    d := pg_get_functiondef(e[1]::regproc);
    if (length(d) - length(replace(d, e[2], ''))) <> length(e[2]) then raise exception 'not found once in %: %', e[1], e[2]; end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $do$;

-- BetSim soccer model. Applied as migration soccer_model.
-- pick_groups: double chance and draw no bet are the same pick as the result; "goals + assists" overlaps both of its parts.
-- (mirrored by pickGroups in index.html)
do $$
declare d text := pg_get_functiondef('public.pick_groups(text,text)'::regprocedure);
begin
  if d not like '%draw_no_bet%' then
    d := replace(d, 'if b in (''h2h'',''h2h_3_way'',''spreads'') then', 'if b in (''h2h'',''h2h_3_way'',''spreads'',''double_chance'',''draw_no_bet'') then');
    d := replace(d, 'if b like ''player_%'' then', 'if b = ''player_goals_assists'' then return array[''p:''||pl||'':goals'', ''p:''||pl||'':assists'']; end if;' || chr(10) || '  if b like ''player_%'' then');
    execute d;
  end if;
end $$;

-- sim_form: a footballer who came off the bench last time is listed as "SUB"; his position is the last one he started in.
do $$
declare d text := pg_get_functiondef('public.sim_form(text,text[],integer)'::regprocedure);
begin
  if d not like '%<> ''SUB''%' then
    d := replace(d, 'select lt.player_id as id, lt.name, lt.team, lt.pos, count(*) as gp', 'select lt.player_id as id, lt.name, lt.team, case when lt.pos = ''SUB'' then coalesce((select r3.pos from r r3 where r3.player_id = lt.player_id and r3.pos <> ''SUB'' order by r3.played_at desc limit 1), lt.pos) else lt.pos end as pos, count(*) as gp');
    execute d;
  end if;
end $$;

-- every 3 minutes: box scores (one competition at a time), models for matches in the next 30 hours, live chances, replays
select cron.schedule('game-sim-soccer-every-3m', '2-59/3 * * * *', format($c$
  select net.http_post(
    url := 'https://lltcxyqoirmglgqdlrxm.supabase.co/functions/v1/game-sim',
    headers := jsonb_build_object('Content-Type','application/json', 'Authorization','%s'),
    body := '{"sport":"soccer"}'::jsonb, timeout_milliseconds := 60000);
$c$, substring((select command from cron.job where jobname = 'cricket-sync') from 'Bearer [A-Za-z0-9._-]+')));
select cron.schedule('model-check-soccer', '4-54/10 * * * *', format($c$
  select net.http_post(
    url := 'https://lltcxyqoirmglgqdlrxm.supabase.co/functions/v1/game-sim',
    headers := jsonb_build_object('Content-Type','application/json', 'Authorization','%s'),
    body := '{"sport":"soccer","action":"check","limit":2}'::jsonb, timeout_milliseconds := 60000);
$c$, substring((select command from cron.job where jobname = 'cricket-sync') from 'Bearer [A-Za-z0-9._-]+')));

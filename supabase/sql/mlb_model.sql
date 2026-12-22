-- BetSim MLB model schedules (March to November). Applied as migration mlb_model.
select cron.schedule('game-sim-mlb-every-2m', '*/2 * * 3-11 *', format($c$
  select net.http_post(
    url := 'https://lltcxyqoirmglgqdlrxm.supabase.co/functions/v1/game-sim',
    headers := jsonb_build_object('Content-Type','application/json', 'Authorization','%s'),
    body := '{"sport":"baseball_mlb"}'::jsonb, timeout_milliseconds := 60000);
$c$, substring((select command from cron.job where jobname = 'cricket-sync') from 'Bearer [A-Za-z0-9._-]+')));
select cron.schedule('model-check-mlb', '9-59/10 * * 3-11 *', format($c$
  select net.http_post(
    url := 'https://lltcxyqoirmglgqdlrxm.supabase.co/functions/v1/game-sim',
    headers := jsonb_build_object('Content-Type','application/json', 'Authorization','%s'),
    body := '{"sport":"baseball_mlb","action":"check","limit":2}'::jsonb, timeout_milliseconds := 60000);
$c$, substring((select command from cron.job where jobname = 'cricket-sync') from 'Bearer [A-Za-z0-9._-]+')));

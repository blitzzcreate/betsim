-- Props budget: per-game requests (props and alt lines) get their own daily count, separate from the 30-minute sync
-- and cash out, and every daily count now runs midnight to midnight US Eastern instead of UTC.

alter table public.api_usage add column if not exists props integer not null default 0;

create or replace function public.add_api_usage(p_credits integer) returns integer
language sql security definer set search_path = public as $$
  insert into api_usage (day, credits) values ((now() at time zone 'America/New_York')::date, p_credits)
  on conflict (day) do update set credits = api_usage.credits + excluded.credits
  returning credits; $$;

create or replace function public.add_cashout_usage(p_credits integer) returns integer
language sql security definer set search_path = public as $$
  insert into api_usage (day, credits, cashout) values ((now() at time zone 'America/New_York')::date, 0, p_credits)
  on conflict (day) do update set cashout = api_usage.cashout + excluded.cashout
  returning cashout; $$;

create or replace function public.add_props_usage(p_credits integer) returns integer
language sql security definer set search_path = public as $$
  insert into api_usage (day, credits, props) values ((now() at time zone 'America/New_York')::date, 0, p_credits)
  on conflict (day) do update set props = api_usage.props + excluded.props
  returning props; $$;

revoke all on function public.add_api_usage(integer), public.add_cashout_usage(integer), public.add_props_usage(integer) from public, anon, authenticated;

-- 600 a day stays the cap on days without a kickoff; days with one get 2000 (a full Sunday slate is about 1,600).
insert into public.app_config (key, value) values ('props_gameday_credit_budget', '2000') on conflict (key) do update set value = excluded.value;

-- Morning preload at 14:07 UTC (9:07 AM Eastern in winter, 10:07 AM in summer). It reuses the 30-minute sync job's
-- request so the project key is not repeated here, and only spends credits on days with a kickoff.
select cron.schedule('sync-nfl-preload', '7 14 * * *',
  (select replace(command, $q$body := '{}'::jsonb$q$, $q$body := '{"action":"preload"}'::jsonb$q$) from cron.job where jobname = 'sync-nfl-every-30m'));

-- Credit limits off (2026-12-22): no monthly reserve, and the sportsbook jobs run more often.
-- The daily caps in app_config were lifted earlier (new_sports.sql). Raise quota_reserve to bring the reserve back.
update public.app_config set value = 0 where key = 'quota_reserve';
select cron.alter_job(jobid, schedule := '7-57/10 * * * *') from cron.job where jobname = 'soccer-feed';
select cron.alter_job(jobid, schedule := '22,52 * * * *') from cron.job where jobname = 'cricket-feed';

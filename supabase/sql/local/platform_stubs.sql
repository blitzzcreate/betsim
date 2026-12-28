-- LOCAL ONLY. Never run this against a Supabase project.
-- Stand-ins for what Supabase provides and plain Postgres doesn't, so the files in supabase/sql can be tried on a throwaway database.
-- Nothing here does any work: cron jobs are stored but never run, and net.http_post refuses. That is on purpose. Several files
-- schedule calls to the live project's functions, so a test database must not have a real pg_cron and pg_net.

do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
  end loop;
end $$;
grant usage on schema public to anon, authenticated, service_role;
-- as on Supabase, new objects in public are open to these roles until a file revokes it
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

create schema cron;
create table cron.job (
  jobid bigint generated always as identity primary key, jobname text unique, schedule text not null, command text not null, active boolean not null default true);

create function cron.schedule(job_name text, schedule text, command text) returns bigint language plpgsql as $$
declare j bigint;
begin
  if job_name is null or schedule is null or command is null then raise exception 'cron.schedule(%): name, schedule and command are all needed', job_name; end if;
  insert into cron.job as c (jobname, schedule, command) values ($1, $2, $3)
    on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning c.jobid into j;
  return j;
end $$;

create function cron.unschedule(job_name text) returns boolean language plpgsql as $$
begin
  delete from cron.job where jobname = $1;
  if not found then raise exception 'could not find valid entry for job ''%''', $1; end if;
  return true;
end $$;

create function cron.alter_job(job_id bigint, schedule text default null, command text default null, database text default null, username text default null, active boolean default null)
returns void language plpgsql as $$
begin
  update cron.job c set schedule = coalesce($2, c.schedule), command = coalesce($3, c.command), active = coalesce($6, c.active) where c.jobid = $1;
  if not found then raise exception 'Job % does not exist or you don''t own it', $1; end if;
end $$;

create schema net;
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000)
returns bigint language plpgsql as $$ begin raise exception 'net.http_post is a local stub: no request was sent to %', url; end $$;

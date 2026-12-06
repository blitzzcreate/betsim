-- Coin-Flip Bot: a real player account that bets $2 on a random spread side of every NFL game,
-- at the real price on the board at the time. Nothing is backfilled: its record starts when it does.
-- Its player id never leaves the database (priv schema is not exposed to the API).

create table if not exists priv.bot (
  one boolean primary key default true check (one),
  player_id uuid not null references public.players(id),
  started_at timestamptz not null default now()
);

create or replace function priv.bot_id() returns uuid
language sql stable security definer set search_path = public, priv as $$ select player_id from priv.bot $$;

do $$ declare v uuid := gen_random_uuid(); begin
  if not exists (select 1 from priv.bot) then
    insert into public.players (id, name, onboarded) values (v, 'Coin-Flip Bot', true);
    insert into priv.bot (player_id) values (v);
  end if;
end $$;

-- One $2 bet per game, placed in the last 24 hours before kickoff, through the same function players use.
create or replace function priv.bot_bet() returns int
language plpgsql security definer set search_path = public, priv as $$
declare b uuid := priv.bot_id(); m record; o bigint; n int := 0;
begin
  if b is null then return 0; end if;
  for m in select x.id from matches x
            where x.status = 'open' and x.commence_time > now() and x.commence_time <= now() + interval '24 hours'
              and not exists (select 1 from bets t where t.player_id = b and t.match_id = x.id)
            order by x.commence_time loop
    if (select count(*) from outcomes where match_id = m.id and market_key = 'spreads' and active and result is null) <> 2 then continue; end if;
    select id into o from outcomes where match_id = m.id and market_key = 'spreads' and active and result is null order by random() limit 1;
    begin
      perform place_outcome_bet(b, o, 2);
      n := n + 1;
    exception when others then null; -- line moved or balance too low: skip this game
    end;
  end loop;
  return n;
end $$;

revoke all on function priv.bot_id() from public, anon, authenticated;
revoke all on function priv.bot_bet() from public, anon, authenticated;

-- Public view of the bot: name, bankroll and its bets. No ids.
create or replace function public.get_bot() returns json
language sql stable security definer set search_path = public, priv as $$
  select json_build_object('name', p.name, 'balance', p.balance, 'start', p.starting_balance, 'since', t.started_at,
    'bets', coalesce((select json_agg(json_build_object('match_id', b.match_id, 'home', m.home, 'away', m.away, 'commence_time', m.commence_time,
        'market_key', b.market_key, 'sel_label', b.sel_label, 'sel_point', b.sel_point, 'odds', b.odds, 'stake', b.stake,
        'status', b.status, 'payout', b.payout, 'settled_at', b.settled_at) order by b.created_at, b.id)
      from bets b join matches m on m.id = b.match_id where b.player_id = p.id), '[]'::json))
  from priv.bot t join players p on p.id = t.player_id
$$;
grant execute on function public.get_bot() to anon, authenticated;

-- The bot's random picks do not count towards "popular picks".
create or replace function public.get_popular() returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(q order by q.players desc, q.id), '[]'::json) from (
    select o.id, o.match_id, o.market_key, o.label, o.player, o.point, o.price, m.home, m.away, m.commence_time, count(distinct t.player_id) as players
      from (select player_id, outcome_id from bets where status = 'pending' and outcome_id is not null
            union all select p.player_id, l.outcome_id from parlay_legs l join parlays p on p.id = l.parlay_id where p.status = 'pending') t
      join outcomes o on o.id = t.outcome_id and o.active join matches m on m.id = o.match_id and m.status = 'open' and m.commence_time > now()
     where t.player_id is distinct from priv.bot_id()
     group by o.id, m.id order by count(distinct t.player_id) desc, o.id limit 12) q $$;

select cron.unschedule('bot-bet-hourly') where exists (select 1 from cron.job where jobname = 'bot-bet-hourly');
select cron.schedule('bot-bet-hourly', '7 * * * *', 'select priv.bot_bet()');

-- New players (and the bot) start with $100.
alter table public.players alter column balance set default 100, alter column starting_balance set default 100;
create or replace function public.reset_balance(p_player uuid) returns players language sql security definer set search_path = public as $$
  update players set balance = 100 where id = p_player returning *;
$$;

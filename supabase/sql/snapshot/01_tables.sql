-- Snapshot of the live database's schema, taken 28 Dec 2026. Tables, sequences, constraints and indexes.
-- File 1 of 3. Generated from the system catalogs, so don't edit it by hand: see README.md.

set search_path = public, extensions;
set check_function_bodies = off;
set client_min_messages = warning;

create schema if not exists priv;

create sequence public.cash_log_id_seq;
create sequence public.duel_bets_id_seq;
create sequence public.duels_id_seq;
create sequence public.leagues_id_seq;
create sequence public.sgp_quotes_id_seq;

create table public.achievement_marks (
  player_id uuid not null,
  key text not null,
  at timestamp with time zone default now() not null,
  constraint achievement_marks_pkey PRIMARY KEY (player_id, key)
);

create table public.api_usage (
  day date not null,
  credits integer default 0 not null,
  cashout integer default 0 not null,
  props integer default 0 not null,
  constraint api_usage_pkey PRIMARY KEY (day)
);

create table public.api_usage_sport (
  day date not null,
  sport text not null,
  props integer default 0 not null,
  constraint api_usage_sport_pkey PRIMARY KEY (day, sport)
);

create table public.app_config (
  key text not null,
  value text not null,
  constraint app_config_pkey PRIMARY KEY (key)
);

create table public.belt_reigns (
  id bigint generated always as identity not null,
  player_id uuid not null,
  since timestamp with time zone default now() not null,
  until timestamp with time zone,
  ret numeric not null,
  prev uuid,
  alerted boolean default false not null,
  constraint belt_reigns_pkey PRIMARY KEY (id)
);

create table public.bet_live_chance (
  kind text not null,
  bet_id bigint not null,
  player_id uuid not null,
  label text not null,
  chance numeric not null,
  sent numeric,
  at timestamp with time zone default now() not null,
  sent_at timestamp with time zone,
  constraint bet_live_chance_pkey PRIMARY KEY (kind, bet_id),
  constraint bet_live_chance_kind_check CHECK ((kind = ANY (ARRAY['b'::text, 'p'::text])))
);

create table public.bet_reactions (
  kind text not null,
  bet_id bigint not null,
  player_id uuid not null,
  emoji text not null,
  at timestamp with time zone default now() not null,
  constraint bet_reactions_pkey PRIMARY KEY (kind, bet_id, player_id, emoji),
  constraint bet_reactions_kind_check CHECK ((kind = ANY (ARRAY['single'::text, 'parlay'::text])))
);

create table public.bet_swings (
  kind text not null,
  bet_id bigint not null,
  player_id uuid not null,
  hi numeric not null,
  lo numeric not null,
  hi_at numeric,
  lo_at numeric,
  series jsonb not null,
  computed_at timestamp with time zone default now() not null,
  constraint bet_swings_pkey PRIMARY KEY (kind, bet_id),
  constraint bet_swings_kind_check CHECK ((kind = ANY (ARRAY['b'::text, 'p'::text])))
);

create table public.bets (
  id bigint generated always as identity not null,
  player_id uuid not null,
  match_id bigint not null,
  pick text,
  stake numeric(12,2) not null,
  odds numeric(6,2) not null,
  status text default 'pending'::text not null,
  payout numeric(12,2) default 0 not null,
  created_at timestamp with time zone default now() not null,
  outcome_id bigint,
  market_key text,
  sel_label text,
  sel_player text,
  sel_point numeric(8,2),
  settled_at timestamp with time zone,
  note text,
  tags text[] default '{}'::text[] not null,
  constraint bets_pkey PRIMARY KEY (id),
  constraint bets_pick_check CHECK (((pick IS NULL) OR (pick = ANY (ARRAY['home'::text, 'draw'::text, 'away'::text])))),
  constraint bets_selection_check CHECK (((pick IS NOT NULL) OR (outcome_id IS NOT NULL))),
  constraint bets_stake_check CHECK ((stake > (0)::numeric)),
  constraint bets_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'won'::text, 'lost'::text, 'void'::text, 'cashed'::text])))
);

create table public.cash_combos (
  parlay_id bigint not null,
  match_id bigint not null,
  outcome_ids bigint[] not null,
  ratio numeric,
  tie numeric,
  at timestamp with time zone default now() not null,
  constraint cash_combos_pkey PRIMARY KEY (parlay_id, match_id)
);

create table public.cash_log (
  id bigint default nextval('cash_log_id_seq'::regclass) not null,
  player_id uuid not null,
  kind text not null,
  bet_id bigint not null,
  src_id bigint not null,
  at timestamp with time zone default now() not null,
  paid numeric not null,
  stake numeric not null,
  fair numeric,
  fee_pct numeric,
  live boolean,
  ctx jsonb,
  constraint cash_log_pkey PRIMARY KEY (id),
  constraint cash_log_kind_check CHECK ((kind = ANY (ARRAY['b'::text, 'p'::text])))
);

create table public.cash_prices (
  outcome_id bigint not null,
  price numeric,
  book text,
  reason text,
  detail text,
  at timestamp with time zone default now() not null,
  constraint cash_prices_pkey PRIMARY KEY (outcome_id)
);

create table public.cash_refresh (
  key text not null,
  at timestamp with time zone default now() not null,
  constraint cash_refresh_pkey PRIMARY KEY (key)
);

create table public.daily_calls (
  player_id uuid not null,
  day date not null,
  match_id bigint not null,
  side text not null,
  at timestamp with time zone default now() not null,
  constraint daily_calls_pkey PRIMARY KEY (player_id, day),
  constraint daily_calls_side_check CHECK ((side = ANY (ARRAY['home'::text, 'away'::text])))
);

create table public.direct_messages (
  id bigint generated always as identity not null,
  a uuid not null,
  b uuid not null,
  body text default ''::text not null,
  bet jsonb,
  at timestamp with time zone default now() not null,
  read_at timestamp with time zone,
  constraint direct_messages_pkey PRIMARY KEY (id)
);

create table public.dm_mutes (
  player_id uuid not null,
  other uuid not null,
  constraint dm_mutes_pkey PRIMARY KEY (player_id, other)
);

create table public.dm_reports (
  id bigint generated always as identity not null,
  reporter uuid not null,
  reported uuid not null,
  reporter_name text,
  reported_name text,
  msgs jsonb not null,
  at timestamp with time zone default now() not null,
  constraint dm_reports_pkey PRIMARY KEY (id)
);

create table public.duel_bets (
  id bigint default nextval('duel_bets_id_seq'::regclass) not null,
  duel_id bigint not null,
  player_id uuid not null,
  match_id bigint not null,
  outcome_id bigint not null,
  market_key text not null,
  sel_label text not null,
  sel_point numeric,
  odds numeric not null,
  stake numeric not null,
  status text default 'pending'::text not null,
  payout numeric default 0 not null,
  created_at timestamp with time zone default now() not null,
  constraint duel_bets_pkey PRIMARY KEY (id)
);

create table public.duel_picks (
  duel_id bigint not null,
  player_id uuid not null,
  match_id bigint not null,
  team text not null,
  point numeric not null,
  status text default 'pending'::text not null,
  created_at timestamp with time zone default now() not null,
  constraint duel_picks_pkey PRIMARY KEY (duel_id, player_id, match_id)
);

create table public.duels (
  id bigint default nextval('duels_id_seq'::regclass) not null,
  challenger uuid not null,
  opponent uuid not null,
  kind text not null,
  status text default 'pending'::text not null,
  budget numeric default 0 not null,
  starts_at timestamp with time zone not null,
  ends_at timestamp with time zone not null,
  created_at timestamp with time zone default now() not null,
  winner uuid,
  done_at timestamp with time zone,
  accepted_at timestamp with time zone,
  sport_key text,
  constraint duels_pkey PRIMARY KEY (id),
  constraint duels_kind_check CHECK ((kind = ANY (ARRAY['sunday'::text, 'week'::text, 'pickem'::text, 'day'::text]))),
  constraint duels_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'declined'::text, 'done'::text])))
);

create table public.friendships (
  a uuid not null,
  b uuid not null,
  status text default 'pending'::text not null,
  created_at timestamp with time zone default now() not null,
  accepted_at timestamp with time zone,
  constraint friendships_pkey PRIMARY KEY (a, b),
  constraint friendships_check CHECK ((a <> b)),
  constraint friendships_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text])))
);

create table public.fut_follows (
  player_id uuid not null,
  outcome_id bigint not null,
  ext text not null,
  name text not null,
  threshold numeric default 5 not null,
  hilo boolean default true not null,
  daily boolean default true not null,
  base numeric,
  last_at timestamp with time zone,
  created_at timestamp with time zone default now() not null,
  constraint fut_follows_pkey PRIMARY KEY (player_id, outcome_id),
  constraint fut_follows_threshold_check CHECK ((threshold = ANY (ARRAY[(2)::numeric, (5)::numeric, (10)::numeric])))
);

create table public.fut_history (
  ext text not null,
  at timestamp with time zone default now() not null,
  days jsonb default '[]'::jsonb not null,
  constraint fut_history_pkey PRIMARY KEY (ext)
);

create table public.game_of_day (
  day date not null,
  match_id bigint not null,
  reason text,
  score numeric,
  picked_at timestamp with time zone default now() not null,
  model_side text,
  model_wins integer,
  model_n integer,
  model_built_at timestamp with time zone,
  model_at timestamp with time zone,
  constraint game_of_day_pkey PRIMARY KEY (day),
  constraint game_of_day_model_side_check CHECK ((model_side = ANY (ARRAY['home'::text, 'away'::text])))
);

create table public.injury_marks (
  player_id uuid not null,
  match_id bigint not null,
  athlete text not null,
  status text default ''::text not null,
  seen_at timestamp with time zone default now() not null,
  constraint injury_marks_pkey PRIMARY KEY (player_id, match_id, athlete)
);

create table public.league_members (
  league_id bigint not null,
  player_id uuid not null,
  joined_at timestamp with time zone default now() not null,
  constraint league_members_pkey PRIMARY KEY (league_id, player_id)
);

create table public.league_messages (
  id bigint generated always as identity not null,
  league_id bigint not null,
  player_id uuid not null,
  body text not null,
  at timestamp with time zone default now() not null,
  constraint league_messages_pkey PRIMARY KEY (id),
  constraint league_messages_body_check CHECK (((length(body) >= 1) AND (length(body) <= 280)))
);

create table public.leagues (
  id bigint default nextval('leagues_id_seq'::regclass) not null,
  name text not null,
  code text not null,
  owner uuid not null,
  created_at timestamp with time zone default now() not null,
  constraint leagues_pkey PRIMARY KEY (id),
  constraint leagues_code_key UNIQUE (code)
);

create table public.line_history (
  id bigint generated always as identity not null,
  match_id bigint not null,
  market_key text not null,
  label text not null,
  point numeric,
  price numeric not null,
  at timestamp with time zone default now() not null,
  constraint line_history_pkey PRIMARY KEY (id)
);

create table public.live_charts (
  ticker text not null,
  at timestamp with time zone default now() not null,
  pts jsonb,
  constraint live_charts_pkey PRIMARY KEY (ticker)
);

create table public.live_marks (
  kind text not null,
  bet_id bigint not null,
  leg bigint default 0 not null,
  player_id uuid not null,
  state text,
  flags text[] default '{}'::text[] not null,
  alert_at timestamp with time zone,
  seen_at timestamp with time zone default now() not null,
  constraint live_marks_pkey PRIMARY KEY (kind, bet_id, leg)
);

create table public.logins (
  player_id uuid not null,
  login_name text not null,
  pin_hash text not null,
  fails integer default 0 not null,
  locked_until timestamp with time zone,
  recovery_hash text,
  recovery_at timestamp with time zone,
  constraint logins_pkey PRIMARY KEY (player_id),
  constraint logins_login_name_key UNIQUE (login_name)
);

create table public.matches (
  id bigint generated always as identity not null,
  sport text not null,
  league text not null,
  home text not null,
  away text not null,
  odds_home numeric(6,2) not null,
  odds_draw numeric(6,2),
  odds_away numeric(6,2) not null,
  status text default 'open'::text not null,
  result text,
  home_score integer,
  away_score integer,
  created_at timestamp with time zone default now() not null,
  settled_at timestamp with time zone,
  source text default 'sim'::text not null,
  external_id text,
  sport_key text,
  commence_time timestamp with time zone,
  bookmaker text,
  odds_updated_at timestamp with time zone,
  espn_id text,
  props_updated_at timestamp with time zone,
  props_markets integer,
  futures_held jsonb,
  kalshi text,
  live_props_at timestamp with time zone,
  kalshi_pre_at timestamp with time zone,
  kalshi_keys text[],
  kalshi_fill_at timestamp with time zone,
  info jsonb,
  constraint matches_pkey PRIMARY KEY (id),
  constraint matches_external_id_key UNIQUE (external_id),
  constraint matches_result_check CHECK ((result = ANY (ARRAY['home'::text, 'draw'::text, 'away'::text]))),
  constraint matches_source_check CHECK ((source = ANY (ARRAY['sim'::text, 'odds_api'::text, 'futures'::text]))),
  constraint matches_status_check CHECK ((status = ANY (ARRAY['open'::text, 'settled'::text, 'void'::text])))
);

create table public.model_check_lines (
  match_id bigint not null,
  sport text not null,
  played_at timestamp with time zone not null,
  kind text not null,
  market_key text not null,
  player text,
  label text not null,
  point numeric,
  model_p numeric not null,
  market_p numeric,
  hit smallint not null
);

create table public.model_check_pairs (
  match_id bigint not null,
  sport text not null,
  played_at timestamp with time zone not null,
  kind text not null,
  n integer not null,
  model_both numeric not null,
  indep numeric not null,
  actual_both integer not null,
  constraint model_check_pairs_pkey PRIMARY KEY (match_id, kind)
);

create table public.model_checks (
  match_id bigint not null,
  sport text not null,
  played_at timestamp with time zone not null,
  built_at timestamp with time zone,
  lines integer default 0 not null,
  checked_at timestamp with time zone default now() not null,
  constraint model_checks_pkey PRIMARY KEY (match_id)
);

create table public.nba_box (
  game_id text not null,
  played_at timestamp with time zone not null,
  season text not null,
  team_id text not null,
  team text not null,
  player_id text not null,
  name text not null,
  starter boolean default false not null,
  min numeric default 0 not null,
  pts integer default 0 not null,
  reb integer default 0 not null,
  ast integer default 0 not null,
  fgm integer default 0 not null,
  fga integer default 0 not null,
  tpm integer default 0 not null,
  tpa integer default 0 not null,
  ftm integer default 0 not null,
  fta integer default 0 not null,
  oreb integer default 0 not null,
  dreb integer default 0 not null,
  stl integer default 0 not null,
  blk integer default 0 not null,
  tov integer default 0 not null,
  constraint nba_box_pkey PRIMARY KEY (game_id, player_id)
);

create table public.notif_log (
  player_id uuid not null,
  kind text not null,
  ref text not null,
  at timestamp with time zone default now() not null,
  constraint notif_log_pkey PRIMARY KEY (player_id, kind, ref)
);

create table public.outcomes (
  id bigint generated always as identity not null,
  match_id bigint not null,
  market_key text not null,
  label text not null,
  player text,
  point numeric(8,2),
  price numeric(10,3) not null,
  book text,
  sel_key text not null,
  active boolean default true not null,
  result text,
  updated_at timestamp with time zone default now() not null,
  prev_price numeric,
  price_changed_at timestamp with time zone,
  ext text,
  side text,
  bid numeric,
  grp text,
  ord numeric,
  changed_at timestamp with time zone,
  constraint outcomes_pkey PRIMARY KEY (id),
  constraint outcomes_match_id_sel_key_key UNIQUE (match_id, sel_key),
  constraint outcomes_result_check CHECK ((result = ANY (ARRAY['won'::text, 'lost'::text, 'void'::text])))
);

create table public.parlay_legs (
  id bigint generated always as identity not null,
  parlay_id bigint not null,
  outcome_id bigint not null,
  match_id bigint not null,
  market_key text,
  sel_label text,
  sel_player text,
  sel_point numeric,
  odds numeric not null,
  status text default 'pending'::text not null,
  constraint parlay_legs_pkey PRIMARY KEY (id)
);

create table public.parlays (
  id bigint generated always as identity not null,
  player_id uuid not null,
  stake numeric not null,
  odds numeric not null,
  status text default 'pending'::text not null,
  payout numeric default 0 not null,
  created_at timestamp with time zone default now() not null,
  settled_at timestamp with time zone,
  note text,
  tags text[] default '{}'::text[] not null,
  constraint parlays_pkey PRIMARY KEY (id)
);

create table public.player_blocks (
  player_id uuid not null,
  blocked uuid not null,
  at timestamp with time zone default now() not null,
  constraint player_blocks_pkey PRIMARY KEY (player_id, blocked)
);

create table public.player_limits (
  player_id uuid not null,
  daily_limit numeric,
  max_bet numeric,
  max_legs integer,
  pending jsonb,
  pending_at timestamp with time zone,
  break_until timestamp with time zone,
  updated_at timestamp with time zone default now() not null,
  constraint player_limits_pkey PRIMARY KEY (player_id)
);

create table public.player_status (
  sport_key text not null,
  team text not null,
  name_key text not null,
  name text not null,
  status text not null,
  at timestamp with time zone default now() not null,
  constraint player_status_pkey PRIMARY KEY (sport_key, team, name_key),
  constraint player_status_status_check CHECK ((status = ANY (ARRAY['out'::text, 'ir'::text, 'doubtful'::text])))
);

create table public.players (
  id uuid not null,
  name text default 'Player'::text not null,
  balance numeric(30,2) default 100 not null,
  created_at timestamp with time zone default now() not null,
  starting_balance numeric default 100 not null,
  onboarded boolean default false not null,
  constraint players_pkey PRIMARY KEY (id),
  constraint players_balance_check CHECK ((balance >= (0)::numeric))
);

create table public.profile_prefs (
  player_id uuid not null,
  is_public boolean default true not null,
  show_record boolean default true not null,
  show_graph boolean default true not null,
  show_picks boolean default true not null,
  show_stakes boolean default false not null,
  show_friends boolean default false not null,
  updated_at timestamp with time zone default now() not null,
  constraint profile_prefs_pkey PRIMARY KEY (player_id)
);

create table public.prop_form (
  match_id bigint not null,
  player text not null,
  stat text not null,
  vals jsonb default '[]'::jsonb not null,
  labels jsonb default '[]'::jsonb not null,
  updated_at timestamp with time zone default now() not null,
  constraint prop_form_pkey PRIMARY KEY (match_id, player, stat)
);

create table public.push_subs (
  endpoint text not null,
  player_id uuid not null,
  p256dh text not null,
  auth text not null,
  kickoff boolean default true not null,
  settled boolean default true not null,
  lines boolean default true not null,
  created_at timestamp with time zone default now() not null,
  social boolean default true not null,
  live jsonb default '{"ach": true, "inj": true, "out": true, "last": true, "lead": true, "prop": true, "close": true}'::jsonb not null,
  constraint push_subs_pkey PRIMARY KEY (endpoint)
);

create table public.resets (
  id bigint generated always as identity not null,
  player_id uuid not null,
  at timestamp with time zone default now() not null,
  approx boolean default false not null,
  bets integer,
  w integer,
  l integer,
  ties integer,
  start numeric,
  ret numeric,
  constraint resets_pkey PRIMARY KEY (id)
);

create table public.room_here (
  match_id bigint not null,
  player_id uuid not null,
  seen_at timestamp with time zone default now() not null,
  constraint room_here_pkey PRIMARY KEY (match_id, player_id)
);

create table public.room_messages (
  id bigint generated always as identity not null,
  match_id bigint not null,
  player_id uuid not null,
  kind text not null,
  body text not null,
  play text,
  at timestamp with time zone default now() not null,
  constraint room_messages_pkey PRIMARY KEY (id),
  constraint room_messages_kind_check CHECK ((kind = ANY (ARRAY['msg'::text, 'rx'::text])))
);

create table public.sgp_quotes (
  id bigint default nextval('sgp_quotes_id_seq'::regclass) not null,
  player_id uuid not null,
  match_id bigint not null,
  outcome_ids bigint[] not null,
  prices numeric[] not null,
  price numeric not null,
  p_joint numeric not null,
  lift numeric not null,
  legs jsonb,
  created_at timestamp with time zone default now() not null,
  expires_at timestamp with time zone not null,
  constraint sgp_quotes_pkey PRIMARY KEY (id)
);

create table public.sim_box (
  sport text not null,
  game_id text not null,
  played_at timestamp with time zone not null,
  season text not null,
  team_id text not null,
  team text not null,
  player_id text not null,
  name text not null,
  pos text,
  starter boolean default false not null,
  stats jsonb not null,
  constraint sim_box_pkey PRIMARY KEY (sport, game_id, player_id)
);

create table public.sim_models (
  match_id bigint not null,
  model jsonb not null,
  dists jsonb,
  inputs text,
  built_at timestamp with time zone default now() not null,
  constraint sim_models_pkey PRIMARY KEY (match_id)
);

create table public.sync_state (
  key text not null,
  last_run_at timestamp with time zone,
  last_ok_at timestamp with time zone,
  last_error text,
  requests_remaining text,
  games_upserted integer,
  games_settled integer,
  constraint sync_state_pkey PRIMARY KEY (key)
);

create table public.transfer_codes (
  code text not null,
  player_id uuid not null,
  expires_at timestamp with time zone not null,
  constraint transfer_codes_pkey PRIMARY KEY (code)
);

create table priv.bots (
  key text not null,
  player_id uuid not null,
  name text not null,
  rule text not null,
  started_at timestamp with time zone default now() not null,
  sort integer not null,
  constraint bots_pkey PRIMARY KEY (key),
  constraint bots_player_id_key UNIQUE (player_id)
);

create table priv.crowd (
  match_id bigint not null,
  players integer not null,
  pct numeric,
  crowd_label text,
  crowd_point numeric,
  crowd_price numeric,
  skipped boolean default false not null,
  at timestamp with time zone default now() not null,
  constraint crowd_pkey PRIMARY KEY (match_id)
);

-- the older tables number their rows from a sequence instead of an identity column
alter sequence public.cash_log_id_seq owned by public.cash_log.id;
alter sequence public.duel_bets_id_seq owned by public.duel_bets.id;
alter sequence public.duels_id_seq owned by public.duels.id;
alter sequence public.leagues_id_seq owned by public.leagues.id;
alter sequence public.sgp_quotes_id_seq owned by public.sgp_quotes.id;

-- Foreign keys
alter table public.achievement_marks add constraint achievement_marks_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.belt_reigns add constraint belt_reigns_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.belt_reigns add constraint belt_reigns_prev_fkey FOREIGN KEY (prev) REFERENCES players(id) ON DELETE SET NULL;
alter table public.bet_reactions add constraint bet_reactions_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.bet_swings add constraint bet_swings_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.bets add constraint bets_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;
alter table public.bets add constraint bets_outcome_id_fkey FOREIGN KEY (outcome_id) REFERENCES outcomes(id);
alter table public.bets add constraint bets_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.cash_combos add constraint cash_combos_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;
alter table public.cash_combos add constraint cash_combos_parlay_id_fkey FOREIGN KEY (parlay_id) REFERENCES parlays(id) ON DELETE CASCADE;
alter table public.cash_log add constraint cash_log_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.cash_prices add constraint cash_prices_outcome_id_fkey FOREIGN KEY (outcome_id) REFERENCES outcomes(id) ON DELETE CASCADE;
alter table public.daily_calls add constraint daily_calls_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;
alter table public.daily_calls add constraint daily_calls_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.direct_messages add constraint direct_messages_a_fkey FOREIGN KEY (a) REFERENCES players(id) ON DELETE CASCADE;
alter table public.direct_messages add constraint direct_messages_b_fkey FOREIGN KEY (b) REFERENCES players(id) ON DELETE CASCADE;
alter table public.dm_mutes add constraint dm_mutes_other_fkey FOREIGN KEY (other) REFERENCES players(id) ON DELETE CASCADE;
alter table public.dm_mutes add constraint dm_mutes_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.duel_bets add constraint duel_bets_duel_id_fkey FOREIGN KEY (duel_id) REFERENCES duels(id) ON DELETE CASCADE;
alter table public.duel_bets add constraint duel_bets_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id);
alter table public.duel_picks add constraint duel_picks_duel_id_fkey FOREIGN KEY (duel_id) REFERENCES duels(id) ON DELETE CASCADE;
alter table public.duel_picks add constraint duel_picks_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id);
alter table public.duels add constraint duels_challenger_fkey FOREIGN KEY (challenger) REFERENCES players(id) ON DELETE CASCADE;
alter table public.duels add constraint duels_opponent_fkey FOREIGN KEY (opponent) REFERENCES players(id) ON DELETE CASCADE;
alter table public.friendships add constraint friendships_a_fkey FOREIGN KEY (a) REFERENCES players(id) ON DELETE CASCADE;
alter table public.friendships add constraint friendships_b_fkey FOREIGN KEY (b) REFERENCES players(id) ON DELETE CASCADE;
alter table public.fut_follows add constraint fut_follows_outcome_id_fkey FOREIGN KEY (outcome_id) REFERENCES outcomes(id) ON DELETE CASCADE;
alter table public.fut_follows add constraint fut_follows_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.game_of_day add constraint game_of_day_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;
alter table public.injury_marks add constraint injury_marks_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.league_members add constraint league_members_league_id_fkey FOREIGN KEY (league_id) REFERENCES leagues(id) ON DELETE CASCADE;
alter table public.league_members add constraint league_members_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.league_messages add constraint league_messages_league_id_fkey FOREIGN KEY (league_id) REFERENCES leagues(id) ON DELETE CASCADE;
alter table public.league_messages add constraint league_messages_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.leagues add constraint leagues_owner_fkey FOREIGN KEY (owner) REFERENCES players(id) ON DELETE CASCADE;
alter table public.line_history add constraint line_history_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;
alter table public.live_marks add constraint live_marks_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.logins add constraint logins_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.model_check_lines add constraint model_check_lines_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;
alter table public.model_check_pairs add constraint model_check_pairs_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;
alter table public.model_checks add constraint model_checks_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;
alter table public.outcomes add constraint outcomes_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;
alter table public.parlay_legs add constraint parlay_legs_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;
alter table public.parlay_legs add constraint parlay_legs_outcome_id_fkey FOREIGN KEY (outcome_id) REFERENCES outcomes(id);
alter table public.parlay_legs add constraint parlay_legs_parlay_id_fkey FOREIGN KEY (parlay_id) REFERENCES parlays(id) ON DELETE CASCADE;
alter table public.parlays add constraint parlays_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.player_blocks add constraint player_blocks_blocked_fkey FOREIGN KEY (blocked) REFERENCES players(id) ON DELETE CASCADE;
alter table public.player_blocks add constraint player_blocks_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.player_limits add constraint player_limits_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.profile_prefs add constraint profile_prefs_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.prop_form add constraint prop_form_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;
alter table public.push_subs add constraint push_subs_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.resets add constraint resets_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.room_here add constraint room_here_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;
alter table public.room_here add constraint room_here_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.room_messages add constraint room_messages_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;
alter table public.room_messages add constraint room_messages_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.sgp_quotes add constraint sgp_quotes_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table public.sim_models add constraint sim_models_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;
alter table public.transfer_codes add constraint transfer_codes_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE;
alter table priv.bots add constraint bots_player_id_fkey FOREIGN KEY (player_id) REFERENCES players(id);
alter table priv.crowd add constraint crowd_match_id_fkey FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE;

-- Indexes (primary keys and unique constraints have made their own)
CREATE UNIQUE INDEX belt_reigns_now ON public.belt_reigns USING btree ((true)) WHERE (until IS NULL);
CREATE INDEX belt_reigns_player ON public.belt_reigns USING btree (player_id);
CREATE INDEX belt_reigns_prev ON public.belt_reigns USING btree (prev);
CREATE INDEX bet_live_chance_at ON public.bet_live_chance USING btree (at);
CREATE INDEX bet_swings_player ON public.bet_swings USING btree (player_id);
CREATE INDEX bets_match_id_idx ON public.bets USING btree (match_id);
CREATE INDEX bets_outcome_id_idx ON public.bets USING btree (outcome_id);
CREATE INDEX bets_player_id_idx ON public.bets USING btree (player_id);
CREATE INDEX cash_combos_match ON public.cash_combos USING btree (match_id);
CREATE INDEX cash_log_bet ON public.cash_log USING btree (kind, bet_id);
CREATE INDEX cash_log_player ON public.cash_log USING btree (player_id, at DESC);
CREATE INDEX direct_messages_pair ON public.direct_messages USING btree (LEAST(a, b), GREATEST(a, b), id DESC);
CREATE INDEX direct_messages_unread ON public.direct_messages USING btree (b) WHERE (read_at IS NULL);
CREATE INDEX duel_bets_duel ON public.duel_bets USING btree (duel_id);
CREATE INDEX friendships_b ON public.friendships USING btree (b);
CREATE INDEX league_messages_league_at ON public.league_messages USING btree (league_id, at DESC);
CREATE INDEX line_history_key ON public.line_history USING btree (match_id, market_key, label, at DESC);
CREATE INDEX matches_source_status_commence_time_idx ON public.matches USING btree (source, status, commence_time);
CREATE INDEX model_check_lines_sport ON public.model_check_lines USING btree (sport, played_at);
CREATE INDEX nba_box_player ON public.nba_box USING btree (season, player_id, played_at DESC);
CREATE INDEX outcomes_book_kalshi_idx ON public.outcomes USING btree (match_id) WHERE (book = 'Kalshi'::text);
CREATE INDEX outcomes_live_ext ON public.outcomes USING btree (ext) WHERE (market_key = 'live'::text);
CREATE INDEX outcomes_market_key_idx ON public.outcomes USING btree (market_key);
CREATE INDEX outcomes_match_id_active_idx ON public.outcomes USING btree (match_id, active);
CREATE INDEX parlay_legs_match ON public.parlay_legs USING btree (match_id) WHERE (status = 'pending'::text);
CREATE INDEX parlay_legs_match_all ON public.parlay_legs USING btree (match_id);
CREATE INDEX parlay_legs_parlay ON public.parlay_legs USING btree (parlay_id);
CREATE INDEX parlays_player ON public.parlays USING btree (player_id);
CREATE INDEX player_status_name ON public.player_status USING btree (sport_key, name_key);
CREATE INDEX resets_player ON public.resets USING btree (player_id, at);
CREATE INDEX room_here_player ON public.room_here USING btree (player_id);
CREATE INDEX room_messages_match ON public.room_messages USING btree (match_id, id DESC);
CREATE UNIQUE INDEX room_messages_one_rx ON public.room_messages USING btree (match_id, player_id, play) WHERE ((kind = 'rx'::text) AND (play IS NOT NULL));
CREATE INDEX room_messages_player ON public.room_messages USING btree (player_id, at DESC);
CREATE INDEX sgp_quotes_player ON public.sgp_quotes USING btree (player_id, created_at DESC);
CREATE INDEX sim_box_player ON public.sim_box USING btree (sport, season, player_id, played_at DESC);
CREATE INDEX sim_box_team ON public.sim_box USING btree (sport, season, team, played_at DESC);

-- Comments
comment on column public.matches.futures_held is 'NFL season futures: picks still alive that have no usable price right now [{label, chance, why: sure|thin}]';

reset client_min_messages;
reset check_function_bodies;
reset search_path;

-- Correlated-pick rule for parlays (applied to the Supabase project as migration "parlay_correlation_rules").
-- Two picks from the same game whose groups overlap can't be in the same parlay. place_parlay() checks this,
-- and index.html mirrors it in pickGroups() so the bet slip can warn before placing.
--   side  : moneyline, spread, alt spread, 3-way, correct score, halftime/fulltime (per period)
--   total : total, alt total, correct score (per period)
--   tt    : a team's total and alt team total
--   p:<player>:<stat> : a player's stat line and its alt ladder; all TD-scorer markets share :td;
--                       combo yards (pass+rush, rush+rec, pass+rush+rec) overlap their parts
create or replace function public.pick_groups(p_key text, p_player text)
returns text[] language plpgsql immutable set search_path = public as $$
declare
  per text := coalesce(substring(p_key from '_(q[1-4]|h[12])$'), '');
  pl  text := coalesce(p_player, '');
  b   text;
begin
  if per <> '' then per := '_' || per; end if;
  b := regexp_replace(p_key, '_(q[1-4]|h[12])$', '');
  b := regexp_replace(b, '_alternate$', '');
  b := regexp_replace(b, '^alternate_', '');
  if b in ('h2h','h2h_3_way','spreads') then return array['side'||per]; end if;
  if b = 'totals' then return array['total'||per]; end if;
  if b = 'correct_score' then return array['side'||per, 'total'||per]; end if;
  if b = 'halftime_fulltime' then return array['side', 'side_h1']; end if;
  if b = 'team_totals' then return array['tt'||per||':'||pl]; end if;
  if b = 'total_tds' then return array['tds'||per]; end if;
  if b in ('player_anytime_td','player_1st_td','player_last_td','player_tds_over') then return array['p:'||pl||':td'||per]; end if;
  if b = 'player_pass_rush_yds' then return array['p:'||pl||':pass_yds'||per, 'p:'||pl||':rush_yds'||per]; end if;
  if b = 'player_rush_reception_yds' then return array['p:'||pl||':rush_yds'||per, 'p:'||pl||':reception_yds'||per]; end if;
  if b = 'player_pass_rush_reception_yds' then return array['p:'||pl||':pass_yds'||per, 'p:'||pl||':rush_yds'||per, 'p:'||pl||':reception_yds'||per]; end if;
  if b like 'player_%' then return array['p:'||pl||':'||substr(b, 8)||per]; end if;
  return array[b||per||':'||pl];
end $$;

-- In place_parlay(), before pricing the legs:
--   select ... from outcomes a join outcomes b on a.match_id = b.match_id and a.id < b.id
--    where a.id = any(p_outcomes) and b.id = any(p_outcomes)
--      and pick_groups(a.market_key, a.player) && pick_groups(b.market_key, b.player)
--   -> raise exception 'These picks are related and can''t be in the same parlay: ...'

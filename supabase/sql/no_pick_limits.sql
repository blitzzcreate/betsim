-- No limit on the picks in a parlay (was 12) or on the picks from one game (was 6, in the sgp function and the app). Applied 2026-12-23.
-- A player's own "picks per parlay" limit (player_limits.max_legs) still counts: they set it themselves.
do $$
declare d text := pg_get_functiondef('public.place_parlay(uuid,bigint[],numeric,bigint[])'::regprocedure); a text := chr(10) || '  if n > 12 then raise exception ''A parlay can have at most 12 picks''; end if;';
begin
  if position('n > 12' in d) = 0 then return; end if;
  if position(a in d) = 0 then raise exception 'anchor missing'; end if;
  execute replace(d, a, '');
end $$;
-- long parlays can pay more than numeric(12,2) holds, and one such win would stop every parlay from settling
alter table public.players alter column balance type numeric(30,2);

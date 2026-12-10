-- Lets the app refresh only the lines that changed since its last look.
-- changed_at is stamped on every insert and update, including when the server pulls a line (active=false),
-- which updated_at does not record. The app asks for rows with changed_at after its last refresh.
alter table public.outcomes add column if not exists changed_at timestamptz;

create or replace function public.outcomes_track()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare lp record;
begin
  new.changed_at := now();
  if tg_op = 'UPDATE' and new.price is distinct from old.price then
    new.prev_price := old.price; new.price_changed_at := now();
  end if;
  if new.active and new.result is null and new.market_key in ('h2h','spreads','totals') then
    select point, price into lp from line_history
      where match_id = new.match_id and market_key = new.market_key and label = new.label order by at desc, id desc limit 1;
    if not found or lp.point is distinct from new.point or lp.price is distinct from new.price then
      insert into line_history (match_id, market_key, label, point, price) values (new.match_id, new.market_key, new.label, new.point, new.price);
    end if;
  end if;
  return new;
end $function$;

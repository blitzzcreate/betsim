-- Profiles are public unless a player chooses private (applied 2026-12-21).
-- Players who existed before this change were saved as private (what they were), so no one was made public without choosing.
insert into profile_prefs (player_id, is_public)
  select p.id, false from players p where not exists (select 1 from profile_prefs f where f.player_id = p.id)
  on conflict (player_id) do nothing;
alter table profile_prefs alter column is_public set default true;

create or replace function public.get_profile_prefs(p_player uuid)
 returns json language sql stable security definer set search_path to 'public'
as $function$
  select json_build_object('name', g.login_name, 'is_public', coalesce(f.is_public, true), 'show_record', coalesce(f.show_record, true), 'show_graph', coalesce(f.show_graph, true),
    'show_picks', coalesce(f.show_picks, true), 'show_stakes', coalesce(f.show_stakes, false), 'show_friends', coalesce(f.show_friends, false))
  from players p left join logins g on g.player_id = p.id left join profile_prefs f on f.player_id = p.id where p.id = p_player
$function$;

create or replace function public.set_profile_prefs(p_player uuid, p_public boolean, p_record boolean, p_graph boolean, p_picks boolean, p_stakes boolean, p_friends boolean)
 returns json language plpgsql security definer set search_path to 'public'
as $function$
begin
  if not exists (select 1 from logins where player_id = p_player) then raise exception 'Set up a username first'; end if;
  insert into profile_prefs (player_id, is_public, show_record, show_graph, show_picks, show_stakes, show_friends)
    values (p_player, coalesce(p_public, true), coalesce(p_record, true), coalesce(p_graph, true), coalesce(p_picks, true), coalesce(p_stakes, false), coalesce(p_friends, false))
    on conflict (player_id) do update set is_public = excluded.is_public, show_record = excluded.show_record, show_graph = excluded.show_graph,
      show_picks = excluded.show_picks, show_stakes = excluded.show_stakes, show_friends = excluded.show_friends, updated_at = now();
  return get_profile_prefs(p_player);
end $function$;

-- get_profile: a player with no saved choice counts as public
do $$ declare d text; begin
  select pg_get_functiondef('public.get_profile'::regproc) into d;
  if position('pub := coalesce(f.is_public, false);' in d) = 0 then raise exception 'get_profile changed'; end if;
  execute replace(d, 'pub := coalesce(f.is_public, false);', 'pub := coalesce(f.is_public, true);');
end $$;

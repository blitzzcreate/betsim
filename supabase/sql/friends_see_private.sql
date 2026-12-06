-- Friends can see each other's profile even when it is private.
-- The owner's item switches (record, graph, picks, stakes, friends) still apply to friends.
-- Everyone else still gets only the username and "private". Run after roster_profiles.sql.
create or replace function public.get_profile(p_player uuid, p_name text) returns json
language plpgsql stable security definer set search_path = public, priv as $$
declare t uuid; nm text; f profile_prefs; own boolean; pub boolean; fr boolean; s_rec boolean; s_graph boolean; s_picks boolean; s_stakes boolean; s_friends boolean;
  pl players; w int; l int; profit numeric; streak int; badges text[] := '{}'; bot_ret numeric; bot_n int; out jsonb;
begin
  select g.player_id, g.login_name into t, nm from logins g where lower(g.login_name) = lower(trim(both from replace(coalesce(p_name, ''), '@', '')));
  if t is null then return null; end if;
  own := t = p_player;
  select * into f from profile_prefs where player_id = t;
  pub := coalesce(f.is_public, false); s_rec := coalesce(f.show_record, true); s_graph := coalesce(f.show_graph, true);
  s_picks := coalesce(f.show_picks, true); s_stakes := coalesce(f.show_stakes, false); s_friends := coalesce(f.show_friends, false);
  own := coalesce(own, false);
  -- friends see a private profile; everyone else gets only the name
  fr := not own and p_player is not null and p_player in (select priv.friends_of(t));
  if not pub and not own and not fr then return json_build_object('name', nm, 'private', true); end if;
  select * into pl from players where id = t;
  select count(*) filter (where r.status = 'won'), count(*) filter (where r.status = 'lost'), coalesce(sum(r.payout - r.stake), 0) into w, l, profit from priv.results() r where r.player_id = t;
  out := jsonb_build_object('name', nm, 'own', own, 'public', pub, 'friend', fr, 'since', pl.created_at, 'n', w + l,
    'shows', jsonb_build_object('record', s_rec, 'graph', s_graph, 'picks', s_picks, 'stakes', s_stakes, 'friends', s_friends));

  -- badges
  select coalesce(max(c), 0) into streak from (
    select count(*) c from (select r.status, row_number() over (order by r.settled_at) - row_number() over (partition by r.status order by r.settled_at) g
                              from priv.results() r where r.player_id = t) q where q.status = 'won' group by q.g) z;
  if streak >= 5 then badges := badges || 'streak5'; end if;
  if exists (select 1 from parlays where player_id = t and status = 'won') then badges := badges || 'parlay'; end if;
  if w + l >= 25 then badges := badges || 'bets25'; end if;
  select count(*), coalesce(sum(b.payout - b.stake), 0) / nullif(max(bp.starting_balance), 0) into bot_n, bot_ret
    from bets b join players bp on bp.id = b.player_id where b.player_id = priv.bot_id() and b.status in ('won','lost');
  if w + l >= 10 and bot_n >= 10 and pl.starting_balance > 0 and profit / pl.starting_balance > bot_ret then badges := badges || 'beatbot'; end if;
  if s_rec then
    out := out || jsonb_build_object('w', w, 'l', l, 'ret', case when pl.starting_balance > 0 then round(100 * profit / pl.starting_balance, 1) end, 'badges', to_jsonb(badges),
      'fav', (select k from (select b.market_key k, count(*) c from bets b where b.player_id = t and b.status in ('won','lost') group by 1
                             union all select 'parlay', count(*) from parlays where player_id = t and status in ('won','lost') having count(*) > 0) q order by c desc limit 1));
  end if;
  if s_graph and pl.starting_balance > 0 then
    out := out || jsonb_build_object('graph', coalesce((select jsonb_agg(round(100 * (pl.starting_balance + q.cum) / pl.starting_balance, 1) order by q.rn)
      from (select row_number() over (order by r.settled_at) rn, sum(r.payout - r.stake) over (order by r.settled_at rows unbounded preceding) cum from priv.results() r where r.player_id = t) q), '[]'::jsonb));
  end if;
  if s_picks then
    out := out || jsonb_build_object('picks', coalesce((select jsonb_agg(to_jsonb(q) - 'ct' order by q.ct desc) from (
      select b.market_key, b.sel_label, b.sel_player, b.sel_point, b.odds, b.status, m.home, m.away, m.commence_time,
             case when s_stakes then b.stake end as stake, case when s_stakes then b.payout end as payout, m.commence_time as ct
        from bets b join matches m on m.id = b.match_id where b.player_id = t and m.commence_time <= now() order by m.commence_time desc, b.id desc limit 8) q), '[]'::jsonb));
    if not own and p_player is not null then
      out := out || jsonb_build_object('both', coalesce((select jsonb_agg(to_jsonb(q) - 'ct' order by q.ct desc) from (
        select m.home, m.away, m.commence_time, m.commence_time as ct,
               a.market_key t_market, a.sel_label t_label, a.sel_player t_player, a.sel_point t_point, a.status t_status,
               v.market_key m_market, v.sel_label m_label, v.sel_player m_player, v.sel_point m_point, v.status m_status
          from (select distinct on (match_id) * from bets where player_id = t order by match_id, stake desc, id) a
          join (select distinct on (match_id) * from bets where player_id = p_player order by match_id, stake desc, id) v on v.match_id = a.match_id
          join matches m on m.id = a.match_id where m.commence_time <= now() order by m.commence_time desc limit 5) q), '[]'::jsonb));
    end if;
  end if;
  if s_friends then
    out := out || jsonb_build_object('friends', coalesce((select jsonb_agg(g.login_name order by g.login_name) from logins g where g.player_id in (select priv.friends_of(t))), '[]'::jsonb));
  end if;
  return out::json;
end $$;
grant execute on function public.get_profile(uuid, text) to anon, authenticated;

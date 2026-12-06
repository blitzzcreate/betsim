// BetSim "notify": sends due web-push notifications (kickoff, bet settled, new lines).
// Called every 5 minutes by pg_cron. The signing key lives in Supabase Vault and is read through a
// service-role-only database function; nothing secret is in this file.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const VAPID_PUBLIC = "BPDjuGMd8Fr1-GvDB7nukhLo3Kqpf2YgGqvglUYXFBwdcVLZT24eFGEuml5VzHwcTrD9w0xhcWB7u5lvtOK-TGw";
const SITE = "https://blitzzcreate.github.io/betsim/";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

Deno.serve(async () => {
  try {
    const { data: due, error } = await db.rpc("due_notifications");
    if (error) throw error;
    if (!due?.length) return Response.json({ ok: true, sent: 0 });
    const { data: priv, error: e2 } = await db.rpc("vapid_private");
    if (e2 || !priv) throw e2 ?? new Error("signing key missing");
    webpush.setVapidDetails(SITE, VAPID_PUBLIC, priv);
    let sent = 0, gone = 0, failed = 0;
    for (const n of due) {
      try {
        await webpush.sendNotification({ endpoint: n.endpoint, keys: { p256dh: n.p256dh, auth: n.auth } },
          JSON.stringify({ title: n.title, body: n.body, url: SITE }), { TTL: 3600 });
        sent++;
      } catch (err) {
        const code = (err as { statusCode?: number })?.statusCode;
        if (code === 404 || code === 410) { await db.rpc("drop_push_sub", { p_endpoint: n.endpoint }); gone++; } else failed++;
      }
    }
    return Response.json({ ok: true, sent, gone, failed });
  } catch (e) {
    return Response.json({ ok: false, error: String((e as Error)?.message ?? e) }, { status: 500 });
  }
});

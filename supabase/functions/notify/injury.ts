// Injury alert logic for BetSim. Pure functions only (no network, no database) so it can be tested on its own.
// A watch row is one player's open prop bets on one athlete in one game, with the injury status last seen ("mark").

export type Watch = { player_id: string; match_id: number; athlete: string; n: number; home: string; away: string; mark: string | null };
export type Alert = Watch & { status: string; prev: string };

// status: the athlete's current status ("" = not on the report), or undefined when it could not be read
export function injuryAlerts(watch: Watch[], statusOf: (w: Watch) => string | undefined) {
  const alerts: Alert[] = [], marks: { player_id: string; match_id: number; athlete: string; status: string }[] = [];
  for (const w of watch) {
    const cur = statusOf(w);
    if (cur === undefined) continue; // unknown: keep whatever was seen before
    marks.push({ player_id: w.player_id, match_id: w.match_id, athlete: w.athlete, status: cur });
    // the first look at a bet is the baseline: the app already showed the status when the bet was placed
    if (w.mark === null || w.mark === undefined || w.mark === cur) continue;
    alerts.push({ ...w, status: cur, prev: w.mark });
  }
  return { alerts, marks };
}

const nick = (t: string) => String(t ?? "").split(" ").slice(-1)[0];
export function injuryText(a: Alert, what?: string | null) {
  const game = `${nick(a.away)} @ ${nick(a.home)}`, bets = `You have ${a.n} open bet${a.n === 1 ? "" : "s"} on this player.`;
  if (!a.status) return { title: `${a.athlete} is off the injury report`, body: `Was ${a.prev.toLowerCase()} for ${game}. ${bets}` };
  const refund = /^out$|reserve/i.test(a.status) ? " Bets are refunded if the player records no stat." : "";
  return { title: `${a.athlete}: ${a.status.toLowerCase()}`, body: `${what ? what + " injury. " : ""}${a.prev ? `Was ${a.prev.toLowerCase()}. ` : "New on the injury report. "}${game}. ${bets}${refund}` };
}

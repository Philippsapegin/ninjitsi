import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { audioRoomKey } from "./audio-telemetry.mjs";

const [room, minuteArg, session] = process.argv.slice(2);
const minute = minuteArg === undefined ? undefined : Number(minuteArg);
if (!/^[a-z0-9-]{1,80}$/.test(room ?? "") || (minute !== undefined && (!Number.isSafeInteger(minute) || minute < 0))) {
  console.error("Usage: node server/audio-telemetry-report.mjs ROOM [MINUTE [BROWSER_SESSION]]");
  process.exitCode = 1;
} else {
  const db = new DatabaseSync(resolve(process.env.DATA_DIR ?? ".data", "audio-telemetry.sqlite"), { readOnly: true });
  try {
    const key = audioRoomKey(room);
    const filter = ["room = ?", "at >= ?"];
    const args = [key, Date.now() - 172_800_000];
    const anchor = session && minute !== undefined ? db.prepare(`SELECT at FROM reports
      WHERE room = ? AND session = ? AND elapsed BETWEEN ? AND ?
      ORDER BY json_extract(payload, '$.marker') DESC, abs(elapsed - ?) LIMIT 1`)
      .get(key, session, Math.max(0, minute * 60 - 15), minute * 60 + 75, minute * 60) : undefined;
    if (anchor) {
      filter.push("at BETWEEN ? AND ?");
      args.push(anchor.at - 45_000, anchor.at + 45_000);
    } else if (minute !== undefined) {
      filter.push("elapsed BETWEEN ? AND ?");
      args.push(Math.max(0, minute * 60 - 15), minute * 60 + 75);
    }
    if (session && !anchor) {
      filter.push("session = ?");
      args.push(session);
    }
    const rows = db.prepare(`SELECT at, payload FROM reports WHERE ${filter.join(" AND ")} ORDER BY at DESC LIMIT 2000`).all(...args);
    for (const row of rows.reverse()) console.log(JSON.stringify({ at: new Date(row.at).toISOString(), ...JSON.parse(row.payload) }));
    if (!rows.length) console.error("No retained samples for the supplied filters.");
  } finally { db.close(); }
}

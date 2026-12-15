import { createHash } from "node:crypto";
import { SlidingWindowRateLimiter } from "./security.mjs";

const ROUTE = /^\/api\/v1\/rooms\/([a-z0-9-]{1,80})\/audio-telemetry$/;
const ID = /^[A-Za-z0-9_.-]{1,128}$/;
const SESSION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const BRACED_TRACK_ID = /^\{([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\}$/i;
const RETENTION_MS = 48 * 60 * 60 * 1000;
const MAX_ROWS = 50_000;
const MAX_PEERS = 64;
const MAX_TRACKS = 2;
export const MAX_AUDIO_TELEMETRY_BYTES = 48 * 1024;

const NUMBERS = ["ssrc", "packetsReceived", "packetsLost", "bytesReceived", "totalAudioEnergy", "totalSamplesDuration",
  "concealedSamples", "jitter", "graphPeak", "volume"];
const FLAGS = ["sourcePaused", "outputPaused", "nativeMuted", "signalledMuted"];
const ENUMS = {
  receiverStats: ["inbound", "missing"], mode: ["webaudio", "element"],
  context: ["running", "suspended", "interrupted", "closed"], trackState: ["live", "ended"],
  action: ["manual-direct-playback", "automatic-direct-playback", "playback-retry"],
};

export const audioRoomKey = room => createHash("sha256").update(room).digest("hex");
const validId = value => typeof value === "string" && ID.test(value);
const oneOf = (value, allowed, fallback) => allowed.includes(value) ? value : fallback;

function sanitizeTrack(track) {
  // Firefox exposes native media track UUIDs with braces.
  const id = typeof track?.id === "string" ? track.id.replace(BRACED_TRACK_ID, "$1") : null;
  if (!validId(id)) return null;
  const result = { id };
  for (const key of NUMBERS) {
    const value = track[key];
    if (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER) result[key] = value;
  }
  for (const key of FLAGS) if (typeof track[key] === "boolean") result[key] = track[key];
  for (const [key, values] of Object.entries(ENUMS)) if (values.includes(track[key])) result[key] = track[key];
  return result;
}

function sanitizeBatch(body) {
  if (!body || typeof body.session !== "string" || !SESSION_ID.test(body.session) || !validId(body.receiver) ||
      !Number.isSafeInteger(body.elapsed) || body.elapsed < 0 || !Array.isArray(body.peers) || body.peers.length > MAX_PEERS) return null;
  return {
    session: body.session,
    receiver: body.receiver,
    elapsed: body.elapsed,
    browser: oneOf(body.browser, ["firefox", "chromium", "safari"], "other"),
    status: oneOf(body.status, ["joined", "reconnecting"], "unknown"),
    transport: oneOf(body.transport, ["p2p", "jvb"], "unknown"),
    marker: body.marker === true,
    visible: typeof body.visible === "boolean" ? body.visible : undefined,
    microphoneMuted: typeof body.microphoneMuted === "boolean" ? body.microphoneMuted : undefined,
    peers: body.peers.flatMap(peer => validId(peer?.id) ? [{
      id: peer.id,
      muted: typeof peer.muted === "boolean" ? peer.muted : undefined,
      tracks: Array.isArray(peer.tracks) ? peer.tracks.slice(0, MAX_TRACKS).map(sanitizeTrack).filter(Boolean) : [],
    }] : []),
  };
}

export async function createAudioTelemetry({ filename, getRoom, verifyAdmission, readJsonBody, json, now = Date.now }) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 2000;
    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY, at INTEGER NOT NULL, room TEXT NOT NULL, member TEXT NOT NULL,
      session TEXT NOT NULL, elapsed INTEGER NOT NULL, payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS report_room_session ON reports(room, session, elapsed);
    CREATE INDEX IF NOT EXISTS report_time ON reports(at);
  `);
  const insert = db.prepare("INSERT INTO reports(at, room, member, session, elapsed, payload) VALUES (?, ?, ?, ?, ?, ?)");
  const pruneAge = db.prepare("DELETE FROM reports WHERE at < ?");
  const pruneCount = db.prepare("DELETE FROM reports WHERE id <= COALESCE((SELECT id FROM reports ORDER BY id DESC LIMIT 1 OFFSET ?), 0)");
  const byMember = new SlidingWindowRateLimiter({ limit: 24, windowMs: 60_000 });
  const global = new SlidingWindowRateLimiter({ limit: 2_400, windowMs: 60_000 });
  let sincePrune = 0;

  function prune() {
    pruneAge.run(now() - RETENTION_MS);
    pruneCount.run(MAX_ROWS);
    sincePrune = 0;
  }
  prune();

  async function handle(request, response, url) {
    const code = ROUTE.exec(url.pathname)?.[1];
    if (!code) return false;
    const reject = (status, error) => { json(response, status, { error }); return true; };
    if (request.method !== "POST") return reject(405, "Audio telemetry is write-only.");
    const token = request.headers.authorization?.match(/^Bearer (\S{1,2048})$/)?.[1];
    const room = getRoom(code);
    const member = token && room && Date.parse(room.expiresAt) > now() && verifyAdmission(token, code);
    if (!member) return reject(403, "Room admission is required.");
    if (!byMember.check(`${code}:${member.id}`).allowed || !global.check("audio-telemetry").allowed) {
      return reject(429, "Audio telemetry rate limit exceeded.");
    }
    let batch;
    try { batch = sanitizeBatch(await readJsonBody(request, MAX_AUDIO_TELEMETRY_BYTES)); }
    catch (error) { return reject(error.message === "request-too-large" ? 413 : 400, "Invalid audio telemetry."); }
    if (!batch) return reject(400, "Invalid audio telemetry.");
    insert.run(now(), audioRoomKey(code), member.id, batch.session, batch.elapsed, JSON.stringify(batch));
    if (++sincePrune >= 250) prune();
    response.writeHead(204, { "Cache-Control": "no-store" });
    response.end();
    return true;
  }

  return { handle, prune, close() { db.close(); } };
}

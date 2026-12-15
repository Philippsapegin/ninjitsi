import { createHash, randomBytes, randomUUID } from "node:crypto";
import { SlidingWindowRateLimiter } from "./security.mjs";

const ROUTE = /^\/api\/v1\/rooms\/([a-z0-9-]{1,80})\/chat-memory$/;
const SECRET = /^[0-9a-f]{64}$/;
const ID = /^[0-9a-f-]{36}$/;
const PAGE = 40;
const TWO_DAYS = 172_800_000;
const hash = value => createHash("sha256").update(value).digest("hex");
const titleOf = title => typeof title === "string" && title.trim().length <= 80 ? title.trim() : "";

export async function createChatMemory({ filename, getRoom, verifyAdmission, isRoomOwner, readJsonBody, json }) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(filename);
  const writes = new SlidingWindowRateLimiter({ limit: 120, windowMs: 60_000 });
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS archives (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, owner TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS members (
      archive TEXT REFERENCES archives(id), member TEXT, PRIMARY KEY (archive, member)
    );
    CREATE INDEX IF NOT EXISTS member_archives ON members(member, archive);
    CREATE TABLE IF NOT EXISTS attached (
      room TEXT PRIMARY KEY, archive TEXT NOT NULL REFERENCES archives(id), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS invites (
      code TEXT PRIMARY KEY, archive TEXT NOT NULL REFERENCES archives(id), expires INTEGER NOT NULL, redeemed_by TEXT
    );
    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY, archive TEXT NOT NULL REFERENCES archives(id), title TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS archive_threads ON threads(archive);
    CREATE TABLE IF NOT EXISTS pinned_threads (thread TEXT PRIMARY KEY REFERENCES threads(id));
    CREATE TABLE IF NOT EXISTS messages (
      seq INTEGER PRIMARY KEY, id TEXT NOT NULL, thread TEXT NOT NULL REFERENCES threads(id),
      member TEXT NOT NULL, sender TEXT NOT NULL, text TEXT NOT NULL, created INTEGER NOT NULL,
      reply INTEGER REFERENCES messages(seq), UNIQUE (thread, member, id)
    );
    CREATE INDEX IF NOT EXISTS thread_messages ON messages(thread, seq);
    CREATE TABLE IF NOT EXISTS cursors (
      thread TEXT REFERENCES threads(id), member TEXT, seq INTEGER NOT NULL, PRIMARY KEY (thread, member)
    );
  `);

  const queries = {
    attachment: db.prepare(`SELECT archives.* FROM attached JOIN archives ON attached.archive = archives.id WHERE room = ?`),
    member: db.prepare(`SELECT 1 FROM members WHERE archive = ? AND member = ?`),
    archives: db.prepare(`SELECT id, title FROM members JOIN archives ON archives.id = members.archive WHERE member = ? ORDER BY created DESC`),
    addArchive: db.prepare(`INSERT INTO archives VALUES (?, ?, ?, ?)`),
    addMember: db.prepare(`INSERT OR IGNORE INTO members VALUES (?, ?)`),
    attach: db.prepare(`INSERT INTO attached VALUES (?, ?, ?) ON CONFLICT(room) DO UPDATE SET archive=excluded.archive, expires=excluded.expires`),
    detach: db.prepare(`DELETE FROM attached WHERE room = ?`),
    invite: db.prepare(`INSERT INTO invites VALUES (?, ?, ?, NULL)`),
    findInvite: db.prepare(`SELECT * FROM invites WHERE code = ? AND expires > ?`),
    redeem: db.prepare(`UPDATE invites SET redeemed_by = ? WHERE code = ?`),
    addThread: db.prepare(`INSERT INTO threads VALUES (?, ?, ?, ?)`),
    thread: db.prepare(`SELECT 1 FROM threads WHERE id = ? AND archive = ?`),
    pin: db.prepare(`INSERT OR IGNORE INTO pinned_threads VALUES (?)`),
    unpin: db.prepare(`DELETE FROM pinned_threads WHERE thread = ?`),
    threads: db.prepare(`SELECT t.id, t.title,
      COALESCE((SELECT max(seq) FROM messages WHERE thread = t.id), 0) AS latest,
      (SELECT count(*) FROM messages WHERE thread = t.id AND member <> ? AND seq > COALESCE(c.seq, 0)) AS unread,
      COALESCE(c.seq, 0) AS lastRead, EXISTS (SELECT 1 FROM pinned_threads WHERE thread = t.id) AS pinned
      FROM threads t LEFT JOIN cursors c ON c.thread = t.id AND c.member = ?
      WHERE t.archive = ? ORDER BY pinned DESC, latest DESC, t.created DESC, t.title`),
    insert: db.prepare(`INSERT INTO messages(id, thread, member, sender, text, created, reply)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(thread, member, id) DO NOTHING`),
    findMessage: db.prepare(`SELECT seq FROM messages WHERE thread = ? AND seq = ?`),
    sent: db.prepare(`SELECT seq FROM messages WHERE thread = ? AND member = ? AND id = ?`),
    markRead: db.prepare(`INSERT INTO cursors VALUES (?, ?, ?) ON CONFLICT(thread, member)
      DO UPDATE SET seq = max(seq, excluded.seq)`),
    pruneInvites: db.prepare(`DELETE FROM invites WHERE expires <= ?`),
    pruneRooms: db.prepare(`DELETE FROM attached WHERE expires <= ?`),
  };

  const selectMessages = `SELECT m.seq, m.sender, m.text, m.created, m.member = ? AS mine,
    r.seq AS reply_seq, r.sender AS reply_sender, substr(r.text, 1, 320) AS reply_text
    FROM messages m LEFT JOIN messages r ON m.reply = r.seq WHERE m.thread = ?`;
  const older = db.prepare(`${selectMessages} AND m.seq < ? ORDER BY m.seq DESC LIMIT ${PAGE + 1}`);
  const newer = db.prepare(`${selectMessages} AND m.seq > ? ORDER BY m.seq ASC LIMIT ${PAGE + 1}`);

  function transaction(change) {
    db.exec("BEGIN IMMEDIATE");
    try { change(); db.exec("COMMIT"); }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  }

  function snapshot(code, member, thread, params) {
    const archive = queries.attachment.get(code);
    const access = archive && queries.member.get(archive.id, member);
    const state = {
      attached: Boolean(archive),
      archive: access ? { id: archive.id, title: archive.title, owner: archive.owner === member } : null,
      archives: queries.archives.all(member),
      threads: access ? queries.threads.all(member, member, archive.id).map(thread => ({ ...thread, pinned: Boolean(thread.pinned) })) : [],
    };
    if (!thread || !access || !queries.thread.get(thread, archive.id)) return state;
    const after = params.get("after");
    const before = params.get("before");
    const rows = after === null
      ? older.all(member, thread, Number(before ?? Number.MAX_SAFE_INTEGER))
      : newer.all(member, thread, Number(after));
    const slice = rows.slice(0, PAGE);
    state.page = {
      thread, more: rows.length > PAGE,
      messages: (after === null ? slice.reverse() : slice).map(row => ({
        id: String(row.seq), seq: row.seq, senderId: "", senderName: row.sender, text: row.text,
        timestamp: row.created, isLocal: Boolean(row.mine),
        ...(row.reply_seq && { replyTo: { messageId: String(row.reply_seq), senderName: row.reply_sender, text: row.reply_text } }),
      })),
    };
    return state;
  }

  async function handle(request, response, url) {
    const [, code] = ROUTE.exec(url.pathname) ?? [];
    if (!code) return false;
    const reply = (status, data) => { json(response, status, data); return true; };
    const room = getRoom(code);
    const token = request.headers.authorization?.match(/^Bearer (\S{1,2048})$/)?.[1];
    const secret = request.headers["x-ninjitsi-chat-memory"];
    const now = Date.now();
    const actor = room && Date.parse(room.expiresAt) > now && token && verifyAdmission(token, code);
    if (!actor || typeof secret !== "string" || !SECRET.test(secret)) return reply(403, { error: "admission" });
    const member = hash(secret);
    const params = url.searchParams;
    if (request.method === "GET") {
      const thread = params.get("thread");
      if ((thread !== null && !ID.test(thread)) || ["before", "after"].some(key =>
        params.has(key) && (!/^\d{1,15}$/.test(params.get(key))))) return reply(400, { error: "invalid" });
      return reply(200, snapshot(code, member, thread, params));
    }
    if (request.method !== "POST") return reply(405, { error: "method" });
    if (!writes.check(`${code}:${actor.id}`).allowed) return reply(429, { error: "rate-limit" });

    let body;
    try { body = await readJsonBody(request); }
    catch (error) { return reply(error.message === "request-too-large" ? 413 : 400, { error: "invalid" }); }
    const action = body?.action;
    const archive = queries.attachment.get(code);
    const access = archive && queries.member.get(archive.id, member);
    const canManageRoom = () => isRoomOwner(room, request.headers["x-ninjitsi-room-owner"]);
    const state = () => snapshot(code, member);

    if (action === "create" || action === "attach" || action === "detach") {
      if (!canManageRoom()) return reply(403, { error: "room-owner" });
      const title = titleOf(body.title);
      if (action === "create") {
        if (!title) return reply(400, { error: "invalid" });
        const id = randomUUID();
        transaction(() => {
          queries.addArchive.run(id, title, member, now);
          queries.addMember.run(id, member);
          queries.addThread.run(randomUUID(), id, request.headers["x-ninjitsi-locale"] === "ru" ? "Общий" : "General", now);
          queries.attach.run(code, id, Date.parse(room.expiresAt));
        });
      } else if (action === "detach") {
        queries.detach.run(code);
      } else {
        if (typeof body.archive !== "string" || !queries.member.get(body.archive, member)) return reply(403, { error: "archive-access" });
        queries.attach.run(code, body.archive, Date.parse(room.expiresAt));
      }
      return reply(200, state());
    }

    if (action === "redeem") {
      const invite = typeof body.invite === "string" && SECRET.test(body.invite) ? hash(body.invite) : "";
      const record = invite && queries.findInvite.get(invite, now);
      if (!record || (record.redeemed_by && record.redeemed_by !== member)) return reply(403, { error: "invite" });
      transaction(() => {
        queries.addMember.run(record.archive, member);
        queries.redeem.run(member, invite);
      });
      return reply(200, state());
    }

    if (!access) return reply(403, { error: "archive-access" });
    if (body.archive !== archive.id) return reply(409, { error: "archive-changed" });
    if (action === "invite") {
      if (archive.owner !== member) return reply(403, { error: "archive-owner" });
      const invite = randomBytes(32).toString("hex");
      queries.invite.run(hash(invite), archive.id, now + TWO_DAYS);
      return reply(201, { invite });
    }
    if (action === "thread") {
      const title = titleOf(body.title);
      if (!title) return reply(400, { error: "invalid" });
      const thread = randomUUID();
      queries.addThread.run(thread, archive.id, title, now);
      return reply(201, { ...state(), thread });
    }

    const thread = body.thread;
    if (typeof thread !== "string" || !queries.thread.get(thread, archive.id)) return reply(404, { error: "thread" });
    if (action === "pin") {
      if (archive.owner !== member) return reply(403, { error: "archive-owner" });
      if (typeof body.pinned !== "boolean") return reply(400, { error: "invalid" });
      (body.pinned ? queries.pin : queries.unpin).run(thread);
      return reply(200, state());
    }
    if (action === "read") {
      if (!Number.isSafeInteger(body.seq) || !queries.findMessage.get(thread, body.seq)) return reply(400, { error: "invalid" });
      queries.markRead.run(thread, member, body.seq);
      return reply(200, {});
    }
    if (action === "send") {
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text || text.length > 4000 || typeof body.id !== "string" || !ID.test(body.id)) return reply(400, { error: "invalid" });
      const reference = Number(body.reply);
      const quote = Number.isSafeInteger(reference) && queries.findMessage.get(thread, reference) ? reference : null;
      queries.insert.run(body.id, thread, member, actor.name || "Participant", text, now, quote);
      return reply(201, { seq: queries.sent.get(thread, member, body.id).seq });
    }
    return reply(400, { error: "invalid" });
  }

  return {
    handle,
    prune(now = Date.now()) { queries.pruneInvites.run(now); queries.pruneRooms.run(now); },
    close() { db.close(); },
  };
}

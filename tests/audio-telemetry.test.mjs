import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { audioRoomKey, createAudioTelemetry, MAX_AUDIO_TELEMETRY_BYTES } from "../server/audio-telemetry.mjs";
import { createBotApi } from "../server/bot-api.mjs";

test("audio telemetry verifies room admission, records only technical fields, correlates sessions, and expires rows", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nin-audio-telemetry-"));
  const filename = join(directory, "audio-telemetry.sqlite");
  let time = Date.now();
  const rooms = new Map(["first-room", "second-room"].map(code => [code, { code, expiresAt: new Date(time + 60_000).toISOString() }]));
  const getRoom = code => rooms.get(code);
  const json = (response, status, body) => Object.assign(response, { status, body });
  const bot = createBotApi({ getRoom, json, readJsonBody: request => request.body });
  const service = await createAudioTelemetry({ filename, getRoom, json, now: () => time,
    verifyAdmission: bot.verifyModulesAdmission, readJsonBody: (request, limit) => {
      assert.equal(limit, MAX_AUDIO_TELEMETRY_BYTES);
      return request.body;
    } });
  const token = bot.issueModulesAdmission(getRoom("first-room"), "Example Listener").token;
  const otherRoomToken = bot.issueModulesAdmission(getRoom("second-room"), "Example Listener").token;
  const session = randomUUID();
  const trackId = randomUUID();
  const body = { session, elapsed: 245, receiver: "browser-a", browser: "firefox", transport: "jvb", status: "joined", marker: true,
    sdp: "unwanted sdp", peers: [{ id: "speaker-b", displayName: "Example Speaker", tracks: [{ id: `{${trackId}}`, packetsReceived: 120,
      totalAudioEnergy: 2, receiverStats: "inbound", mode: "webaudio", text: "unwanted message", dataUrl: "unwanted content" }] },
    { id: "speaker-c", tracks: [] }] };

  async function send(payload, { method = "POST", authorization = token } = {}) {
    const response = { writeHead(status) { this.status = status; }, end() {} };
    const path = new URL("http://localhost/api/v1/rooms/first-room/audio-telemetry");
    assert.equal(await service.handle({ method, headers: { authorization: `Bearer ${authorization}` }, body: payload }, response, path), true);
    return response.status;
  }

  try {
    assert.equal(await send(body, { method: "GET" }), 405);
    assert.equal(await send(body, { authorization: otherRoomToken }), 403);
    assert.equal(await send({ ...body, session: "invalid" }), 400);
    assert.equal(await send(body), 204);
    const otherSession = randomUUID();
    assert.equal(await send({ ...body, session: otherSession, marker: false, elapsed: 34, receiver: "browser-c" }), 204);

    const db = new DatabaseSync(filename, { readOnly: true });
    try {
      const row = db.prepare("SELECT room, payload FROM reports WHERE session = ?").get(session);
      assert.equal(row.room, audioRoomKey("first-room"));
      assert.doesNotMatch(row.payload, /Example|unwanted|dataUrl|sdp/);
      const decoded = JSON.parse(row.payload);
      assert.equal(decoded.peers[0].tracks[0].id, trackId);
      assert.equal(decoded.peers[0].tracks[0].packetsReceived, 120);
      assert.deepEqual(decoded.peers[1].tracks, []);
      const report = execFileSync(process.execPath, ["server/audio-telemetry-report.mjs", "first-room", "4", session],
        { encoding: "utf8", env: { ...process.env, DATA_DIR: directory }, stdio: ["ignore", "pipe", "ignore"] });
      const entries = report.trim().split("\n").map(line => JSON.parse(line));
      assert.deepEqual(new Set(entries.map(entry => entry.session)), new Set([session, otherSession]));

      time += 48 * 60 * 60 * 1000 + 1;
      service.prune();
      assert.equal(db.prepare("SELECT count(*) AS count FROM reports").get().count, 0);
      assert.equal(await send(body), 403);
    } finally { db.close(); }
  } finally {
    service.close();
    await rm(directory, { recursive: true, force: true });
  }
});

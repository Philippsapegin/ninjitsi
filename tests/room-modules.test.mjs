import assert from "node:assert/strict";
import test from "node:test";
import { createBotApi } from "../server/bot-api.mjs";
import { createRoomModules } from "../server/room-modules.mjs";
import { permits, subroomOf } from "../lib/roomModules.ts";

const room = { code: "sample-room", expiresAt: new Date(Date.now() + 60_000).toISOString() };
const otherRoom = { ...room, code: "other-room" };

test("room modules share slot layouts and directional channel permissions through room-scoped admission", async () => {
  const getRoom = code => [room, otherRoom].find(record => record.code === code);
  const readJsonBody = async request => request.body;
  const json = (response, status, data) => Object.assign(response, { status, data });
  const auth = createBotApi({ getRoom, readJsonBody, json });
  const desired = [];
  const api = createRoomModules({ getRoom, verifyAdmission: auth.verifyModulesAdmission, readJsonBody, json,
    issueJitsiToken: () => "test-only-jitsi-credential", soundscape: {
      sync: async sources => { desired.push(sources); return Object.fromEntries(sources.map(source => [source.key, { status: "connected", endpoint: "bot" }])); },
      action: async () => {},
    } });
  const alice = auth.issueModulesAdmission(room, "Alice");
  const bob = auth.issueModulesAdmission(room, "Bob");
  const call = async (member, body, code = room.code) => {
    const response = {};
    const request = { method: body ? "POST" : "GET", body, headers: { authorization: `Bearer ${member.token}` } };
    assert(await api.handle(request, response, new URL(`http://local/api/v1/rooms/${code}/modules`)));
    return response;
  };
  assert.equal((await call(alice, undefined, otherRoom.code)).status, 401);
  assert.deepEqual((await call(alice)).data.enabled, { soundscape: false, layout: false, subrooms: false });
  assert.equal((await call(alice, { action: "move", mode: "grid", slot: 1, x: .3, y: .5 })).status, 400);
  await call(alice, { action: "toggle", module: "layout", enabled: true });
  await call(bob, { action: "move", mode: "grid", slot: 1, x: .3, y: .5 });
  await call(alice, { action: "move", mode: "stage", slot: 0, x: .6, y: 1 });
  assert.deepEqual((await call(bob)).data.layout, { grid: { 1: { x: .3, y: .5 } }, stage: { 0: { x: .6, y: 1 } } });

  await call(alice, { action: "toggle", module: "subrooms", enabled: true });
  await call(alice, { action: "command", text: "/subroom join stage" });
  await call(bob, { action: "command", text: "/subroom join audience" });
  await call(alice, { action: "command", text: "/subroom rule stage audience audio allow" });
  await call(bob, { action: "command", text: "/subroom rule audience stage chat allow" });
  const { data: state } = await call(bob);
  assert.equal(subroomOf(state, alice.id), "stage");
  assert.equal(subroomOf(state, bob.id), "audience");
  assert.equal(permits(state, "stage", "audience", "audio"), true);
  assert.equal(permits(state, "audience", "stage", "audio"), false);
  assert.equal(permits(state, "stage", "audience", "video"), false);
  assert.equal(permits(state, "audience", "stage", "chat"), true);
  assert.equal(permits(state, "audience", "audience", "video"), true);
  await call(bob, { action: "command", text: "/subroom overlay audience avatar" });
  assert.equal((await call(alice)).data.groups.audience, "avatar");
  await call(alice, { action: "toggle", module: "soundscape", enabled: true });
  await call(bob, { action: "source", id: "rain", group: "audience", enabled: true });
  await api.maintain();
  assert.equal(desired.at(-1).find(source => source.id === "rain").group, "audience");
  const { data: sources } = await call(alice);
  assert.equal(sources.sources.rain.status, "connected");
  assert(!JSON.stringify(sources).includes("test-only-jitsi-credential"));
  await call(alice, { action: "toggle", module: "soundscape", enabled: false });
  await api.maintain();
  assert.deepEqual(desired.at(-1), []);
});

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createBotApi } from "../server/bot-api.mjs";
import { createChatMemory } from "../server/chat-memory.mjs";

test("chat memory keeps room and archive admission separate and survives a restart and a new room", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nin-memory-"));
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const rooms = new Map(["first", "second"].map(code => [code, { code, expiresAt }]));
  const json = (response, status, data) => Object.assign(response, { status, data });
  const readJsonBody = request => request.body;
  const getRoom = code => rooms.get(code);
  const bot = createBotApi({ getRoom, json, readJsonBody });
  const options = { filename: join(directory, "memory.sqlite"), getRoom, json, readJsonBody,
    verifyAdmission: bot.verifyModulesAdmission, isRoomOwner: (room, token) => token === `owner-${room.code}` };
  let memory = await createChatMemory(options);
  const owner = "a".repeat(64), guest = "b".repeat(64), other = "c".repeat(64);
  const admissions = new Map();
  function admission(room, member) {
    const key = `${room}:${member}`;
    if (!admissions.has(key)) admissions.set(key, bot.issueModulesAdmission(rooms.get(room), member === owner ? "Host" : "Guest").token);
    return admissions.get(key);
  }
  async function request(room, member, body, { query = "", host = false, token = admission(room, member) } = {}) {
    const response = {};
    const headers = { authorization: `Bearer ${token}`, "x-ninjitsi-chat-memory": member,
      ...(host && { "x-ninjitsi-room-owner": `owner-${room}` }) };
    assert.equal(await memory.handle({ method: body ? "POST" : "GET", body, headers }, response,
      new URL(`http://local/api/v1/rooms/${room}/chat-memory${query}`)), true);
    return response;
  }

  try {
    assert.equal((await request("first", guest, { action: "create", title: "Archive" })).status, 403);
    const created = await request("first", owner, { action: "create", title: "Night Watch" }, { host: true });
    assert.equal(created.status, 200);
    const archive = created.data.archive.id;
    const thread = created.data.threads[0].id;
    const { data: locked } = await request("first", guest, undefined, { query: `?thread=${thread}` });
    assert.equal(locked.attached, true);
    assert.equal(locked.archive, null);
    assert.equal(locked.page, undefined);
    assert.equal((await request("second", owner, undefined, { token: admission("first", owner) })).status, 403);
    const { data: invitation } = await request("first", owner, { action: "invite", archive });
    assert.equal((await request("first", guest, { action: "redeem", invite: invitation.invite })).status, 200);
    assert.equal((await request("first", guest, { action: "redeem", invite: invitation.invite })).status, 200);
    assert.equal((await request("first", other, { action: "redeem", invite: invitation.invite })).status, 403);
    assert.equal((await request("first", guest, { action: "invite", archive })).status, 403);
    const lore = (await request("first", guest, { action: "thread", archive, title: "Lore" })).data.thread;
    assert.equal((await request("first", guest, { action: "pin", archive, thread: lore, pinned: true })).status, 403);
    const pinned = await request("first", owner, { action: "pin", archive, thread: lore, pinned: true });
    assert.equal(pinned.data.threads[0].id, lore);
    assert.equal(pinned.data.threads[0].pinned, true);

    const message = { action: "send", archive, thread, id: randomUUID(), text: "We found the passage." };
    const sent = await request("first", owner, message);
    assert.equal(sent.status, 201);
    assert.deepEqual((await request("first", owner, { ...message, text: "Duplicate" })).data, sent.data);
    for (let index = 0; index < 41; index++) {
      const reply = await request("first", owner, { ...message, id: randomUUID(), text: `Entry ${index}`, reply: sent.data.seq });
      assert.equal(reply.status, 201);
    }
    const fresh = await request("first", guest, undefined, { query: `?thread=${thread}` });
    assert.equal(fresh.data.page.messages.length, 40);
    assert.equal(fresh.data.page.more, true);
    assert.equal(fresh.data.threads.find(item => item.id === thread).unread, 42);
    assert.equal(fresh.data.page.messages[0].replyTo.text, message.text);
    const earlier = await request("first", guest, undefined, { query: `?thread=${thread}&before=${fresh.data.page.messages[0].seq}` });
    assert.deepEqual(earlier.data.page.messages.map(item => item.text), [message.text, "Entry 0"]);
    await request("first", guest, { action: "read", archive, thread, seq: fresh.data.page.messages.at(-1).seq });
    assert.equal((await request("first", guest)).data.threads.find(item => item.id === thread).unread, 0);

    memory.close();
    memory = await createChatMemory(options);
    assert.equal((await request("second", owner, { action: "attach", archive }, { host: true })).data.archive.title, "Night Watch");
    assert.equal((await request("second", guest)).data.threads[0].pinned, true);
    assert.equal((await request("second", guest, undefined, { query: `?thread=${thread}&before=4` })).data.page.messages[0].text, message.text);
    assert.equal((await request("second", owner, { action: "detach" }, { host: true })).data.attached, false);
    assert.equal((await request("second", guest, { ...message, id: randomUUID() })).status, 403);
  } finally {
    memory.close();
    await rm(directory, { recursive: true, force: true });
  }
});

import { randomUUID } from "node:crypto";
import { SlidingWindowRateLimiter } from "./security.mjs";

const MODULES = ["soundscape", "layout", "subrooms"];
const MAIN = "main";
const GROUP = /^[a-z][a-z0-9-]{0,23}$/;
const ASSET = /^[a-f0-9]{64}$/;
const CHANNEL = { audio: 1, video: 2, chat: 4, all: 7 };
const COMMANDS = "/subroom join NAME · /subroom leave · /subroom list · /subroom rule FROM TO audio|video|chat|all allow|deny · /subroom overlay NAME profile|avatar|ASSET";
const ACTIVE_MS = 150_000;

function createState() {
  return {
    enabled: { soundscape: false, layout: false, subrooms: false },
    layout: { grid: new Map(), stage: new Map() },
    members: new Map(), groups: new Map([[MAIN, "profile"]]), rules: new Map(),
    sources: new Map([["main", { group: null, status: "off" }]]),
    touched: Date.now(), version: 0,
  };
}

function command(state, actor, text) {
  const [prefix, verb, ...args] = typeof text === "string" && text.length <= 256 ? text.trim().toLowerCase().split(/\s+/) : [];
  if (prefix !== "/subroom" || !state.enabled.subrooms) return "Enable Subrooms on the module panel first.";
  if (!verb || verb === "help") return COMMANDS;
  if (verb === "list" && !args.length) {
    return [...state.groups].map(([group]) => {
      const names = [...state.members.values()].filter(member => member.group === group).map(member => member.name);
      return `${group} — ${names.length ? names.join(", ") : "0"}`;
    }).join("\n");
  }
  if (verb === "leave" && !args.length) {
    actor.group = MAIN;
    return `← ${MAIN}`;
  }
  const [from, to, channel, direction] = args;
  if ((verb === "join" && args.length === 1 && GROUP.test(from)) ||
      (verb === "rule" && args.length === 4 && GROUP.test(from) && GROUP.test(to) &&
        Object.hasOwn(CHANNEL, channel) && ["allow", "deny"].includes(direction)) ||
      (verb === "overlay" && args.length === 2 && GROUP.test(from) &&
        (["profile", "avatar"].includes(to) || ASSET.test(to)))) {
    const groups = new Set([...state.groups.keys(), from, ...(verb === "rule" ? [to] : [])]);
    if (groups.size > 16) return "This meeting already has 16 subrooms.";
    for (const group of groups) if (!state.groups.has(group)) state.groups.set(group, "profile");
    if (verb === "join") {
      actor.group = from;
      return `→ ${from}`;
    }
    if (verb === "overlay") {
      state.groups.set(from, to);
      return `${from} · ${to}`;
    }
    const key = `${from}:${to}`;
    const bits = state.rules.get(key) ?? (from === to ? 7 : 0);
    state.rules.set(key, direction === "allow" ? bits | CHANNEL[channel] : bits & ~CHANNEL[channel]);
    return `${from} → ${to} · ${channel} ${direction}`;
  }
  return COMMANDS;
}

export function createRoomModules({ getRoom, verifyAdmission, readJsonBody, json, soundscape, issueJitsiToken }) {
  const rooms = new Map();
  const epoch = randomUUID();
  const reads = new SlidingWindowRateLimiter({ limit: 150, windowMs: 60_000 });
  const writes = new SlidingWindowRateLimiter({ limit: 45, windowMs: 60_000 });
  let syncing = false;

  function snapshot(state, member) {
    return {
      enabled: state.enabled, member, epoch, version: state.version,
      layout: { grid: Object.fromEntries(state.layout.grid), stage: Object.fromEntries(state.layout.stage) },
      groups: Object.fromEntries(state.groups), rules: Object.fromEntries(state.rules),
      membership: Object.fromEntries([...state.members].map(([id, value]) => [id, value.group])),
      sources: Object.fromEntries(state.sources),
    };
  }

  async function maintain() {
    if (syncing) return;
    syncing = true;
    try {
      const desired = [];
      const now = Date.now();
      for (const [code, state] of rooms) {
        const room = getRoom(code);
        if (!room || Date.parse(room.expiresAt) <= now || now - state.touched > 5 * ACTIVE_MS) {
          rooms.delete(code);
          continue;
        }
        for (const [id, member] of state.members) if (now - member.seen > 2 * ACTIVE_MS) {
          state.members.delete(id);
          state.version += 1;
        }
        if (!state.enabled.soundscape || now - state.touched > ACTIVE_MS) continue;
        for (const [id, source] of state.sources) {
          desired.push({ key: `${code}:${id}`, room: code, id, group: source.group, token: issueJitsiToken(room, "Soundscape") });
        }
      }
      const live = await soundscape.sync(desired);
      for (const [code, state] of rooms) for (const [id, source] of state.sources) {
        const status = state.enabled.soundscape ? live[`${code}:${id}`]?.status ?? "connecting" : "off";
        const endpoint = state.enabled.soundscape ? live[`${code}:${id}`]?.endpoint : undefined;
        if (status !== source.status || endpoint !== source.endpoint) state.version += 1;
        Object.assign(source, { status, endpoint });
      }
    } catch {
      for (const state of rooms.values()) for (const source of state.sources.values()) {
        if (state.enabled.soundscape && source.status !== "unavailable") {
          source.status = "unavailable";
          state.version += 1;
        }
      }
    } finally { syncing = false; }
  }

  async function handle(request, response, url) {
    const match = url.pathname.match(/^\/api\/v1\/rooms\/([a-z0-9-]{1,80})\/modules$/);
    if (!match) return false;
    const [, code] = match;
    const token = request.headers.authorization?.match(/^Bearer (\S{1,2048})$/)?.[1];
    const actor = token && verifyAdmission(token, code);
    const room = getRoom(code);
    if (!actor || !room || Date.parse(room.expiresAt) <= Date.now()) {
      json(response, 401, { error: "Room module admission required." });
      return true;
    }
    const isRead = request.method === "GET";
    if (!(isRead ? reads : writes).check(actor.id).allowed) {
      json(response, 429, { error: "Too many requests to room modules." });
      return true;
    }
    const state = rooms.get(code) ?? createState();
    rooms.set(code, state);
    state.touched = Date.now();
    const member = state.members.get(actor.id) ?? { name: actor.name || "Participant", group: MAIN };
    if (!state.members.has(actor.id) && state.members.size >= 160) {
      json(response, 503, { error: "Room module participant limit reached." });
      return true;
    }
    if (!state.members.has(actor.id)) state.version += 1;
    member.seen = state.touched;
    state.members.set(actor.id, member);
    if (isRead) {
      json(response, 200, snapshot(state, actor.id));
      return true;
    }
    if (request.method !== "POST") {
      json(response, 405, { error: "Method not allowed." });
      return true;
    }
    let body;
    try { body = await readJsonBody(request); } catch { /* Invalid body. */ }
    let notice;
    if (body?.action === "toggle" && MODULES.includes(body.module) && typeof body.enabled === "boolean") {
      state.enabled[body.module] = body.enabled;
      if (body.module === "soundscape") {
        for (const source of state.sources.values()) {
          source.status = body.enabled ? "connecting" : "off";
          if (!body.enabled) delete source.endpoint;
        }
        void maintain();
      }
    } else if (body?.action === "move" && state.enabled.layout && ["grid", "stage"].includes(body.mode) &&
        Number.isInteger(body.slot) && body.slot >= 0 && body.slot < 160 &&
        [body.x, body.y].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
      state.layout[body.mode].set(body.slot, { x: body.x, y: body.y });
    } else if (body?.action === "command") {
      notice = command(state, member, body.text);
    } else if (body?.action === "source" && state.enabled.soundscape && typeof body.id === "string" && GROUP.test(body.id) &&
        (body.group === null || state.groups.has(body.group)) && typeof body.enabled === "boolean" &&
        (body.enabled || body.id !== "main") &&
        (state.sources.has(body.id) || state.sources.size < 8)) {
      if (body.enabled) state.sources.set(body.id, { group: body.group, status: "connecting" });
      else if (body.id !== "main") state.sources.delete(body.id);
      void maintain();
    } else if (["play", "stop"].includes(body?.action) && state.enabled.soundscape && state.sources.has(body.id)) {
      if (body.action === "play" && (typeof body.file !== "string" ||
          !/^[a-zA-Z0-9_-]{1,80}\.(mp3|wav|ogg|webm|m4a)$/i.test(body.file) || typeof body.loop !== "boolean")) {
        json(response, 400, { error: "Invalid sound asset." });
        return true;
      }
      try { await soundscape.action(`${code}:${body.id}`, body); }
      catch { json(response, 409, { error: "The soundscape or sound asset is unavailable." }); return true; }
    } else {
      json(response, 400, { error: "Invalid room module action." });
      return true;
    }
    state.version += 1;
    json(response, 200, { ...snapshot(state, actor.id), notice });
    return true;
  }
  return { handle, maintain };
}

export function createSoundscapeClient(url, key) {
  async function post(path, body) {
    if (!url || !key) throw Error("Soundscape service is not configured");
    const response = await fetch(new URL(path, url), {
      method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(8_000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    });
    if (!response.ok) throw Error(`Soundscape service returned ${response.status}`);
    return response.json();
  }
  return { sync: sources => post("/sync", sources), action: (id, body) => post("/action", { ...body, id }) };
}

import { createHash, timingSafeEqual } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "playwright-core";

const origin = new URL(process.env.JITSI_URL ?? "http://localhost:8000").origin;
const secret = process.env.NINJITSI_SOUNDSCAPE_SECRET;
if (!secret || secret.length < 32) throw new Error("NINJITSI_SOUNDSCAPE_SECRET must be set");
const expected = Buffer.from(`Bearer ${createHash("sha256").update(`ninjitsi.soundscape:${secret}`).digest("hex")}`);
const sessions = new Map();
const MAX_SESSIONS = 8;
let lastSync = Date.now();
let browser;

function getBrowser() {
  if (!browser) browser = chromium.launch({
    executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required"],
  }).then(instance => {
    instance.on("disconnected", () => { browser = undefined; });
    return instance;
  }).catch(error => { browser = undefined; throw error; });
  return browser;
}

async function close(session) {
  session.closed = true;
  if (!session.page) return;
  if (session.status === "connected") {
    await Promise.race([session.page.evaluate(() => window.soundscape.leave()), new Promise(resolve => setTimeout(resolve, 750))]).catch(() => undefined);
  }
  await session.page.context().close().catch(() => undefined);
}

async function connect(source, session) {
  try {
    const page = await (await getBrowser()).newPage({ viewport: { width: 640, height: 360 } });
    session.page = page;
    if (session.closed) { await close(session); return; }
    const address = `${origin}/ninjitsi-soundscape-shell`;
    await page.route(address, route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Nin Soundscape</title>" }));
    await page.goto(address, { waitUntil: "domcontentloaded", timeout: 12_000 });
    await page.addScriptTag({ url: `${origin}/config.js` });
    await page.addScriptTag({ url: `${origin}/libs/lib-jitsi-meet.min.js` });
    await page.exposeFunction("soundscapeDisconnected", () => { if (!session.closed) session.status = "unavailable"; });
    session.endpoint = await page.evaluate(async ({ room, token, id }) => {
      const { JitsiMeetJS: jitsi, config } = window;
      const service = new URL(config.websocket ?? config.bosh, location.origin);
      service.searchParams.set("room", room);
      const options = { ...config, serviceUrl: service.href, disableAudioLevels: true };
      if (config.bosh) options.bosh = new URL(config.bosh, location.origin).href;
      if (config.websocket) options.websocket = new URL(config.websocket, location.origin).href;
      const timeout = (promise, label) => Promise.race([promise, new Promise((_, reject) => {
        setTimeout(() => reject(new Error(label)), 15_000);
      })]);
      jitsi.init(options);
      const context = new AudioContext();
      const output = context.createMediaStreamDestination();
      const silence = new ConstantSourceNode(context, { offset: 0 });
      silence.connect(output);
      silence.start();
      await context.resume();
      const [track] = jitsi.createLocalTracksFromMediaStreams([{
        stream: output.stream, track: output.stream.getAudioTracks()[0], mediaType: "audio", sourceType: "external",
      }]);
      const connection = new jitsi.JitsiConnection(null, token, options);
      const connectionEvents = jitsi.events.connection;
      await timeout(new Promise((resolve, reject) => {
        connection.addEventListener(connectionEvents.CONNECTION_ESTABLISHED, resolve);
        connection.addEventListener(connectionEvents.CONNECTION_FAILED, reject);
        connection.connect();
      }), "Could not connect Soundscape to Jitsi");
      connection.addEventListener(connectionEvents.CONNECTION_DISCONNECTED, () => window.soundscapeDisconnected());
      const conference = connection.initJitsiConference(room, options);
      const events = jitsi.events.conference;
      conference.setDisplayName("Soundscape");
      conference.setLocalParticipantProperty("ninjitsiSoundscapeSource", id);
      await timeout(new Promise((resolve, reject) => {
        conference.on(events.CONFERENCE_JOINED, resolve);
        conference.on(events.CONFERENCE_FAILED, reject);
        conference.join();
      }), "Could not join the room");
      await timeout(conference.addTrack(track), "Could not publish Soundscape audio");
      const playing = new Set();
      const stop = () => { for (const node of playing) node.stop(); playing.clear(); };
      window.soundscape = {
        async play(bytes, loop) {
          if (playing.size >= 8) throw new Error("Too many sounds");
          const decoded = await context.decodeAudioData(Uint8Array.from(atob(bytes), char => char.charCodeAt(0)).buffer);
          const node = new AudioBufferSourceNode(context, { buffer: decoded, loop });
          playing.add(node);
          node.onended = () => { playing.delete(node); node.disconnect(); };
          node.connect(output);
          node.start();
        },
        stop,
        async leave() { stop(); await conference.leave(); connection.disconnect(); await context.close(); },
      };
      return conference.myUserId();
    }, source);
    if (!session.closed) session.status = "connected";
  } catch (error) {
    if (!session.closed) {
      session.status = "unavailable";
      console.error(`Soundscape connection: ${String(error?.message ?? error).slice(0, 240)}`);
      await session.page?.context().close().catch(() => undefined);
    }
  }
}

function start(source) {
  const session = { status: "connecting", started: Date.now() };
  sessions.set(source.key, session);
  void connect(source, session);
}

function synchronize(sources) {
  if (!Array.isArray(sources) || sources.length > 10_000) throw Error("Invalid sources");
  lastSync = Date.now();
  const wanted = new Map(sources.filter(source => typeof source.room === "string" && /^[a-z0-9-]{1,80}$/.test(source.room) &&
    typeof source.id === "string" && /^[a-z][a-z0-9-]{0,23}$/.test(source.id) && source.key === `${source.room}:${source.id}`).map(source => [source.key, source]));
  for (const [key, session] of sessions) {
    if (!wanted.has(key) || (session.status === "unavailable" && Date.now() - session.started > 12_000)) {
      sessions.delete(key);
      void close(session);
    }
  }
  for (const source of wanted.values()) if (!sessions.has(source.key) && sessions.size < MAX_SESSIONS) start(source);
  return Object.fromEntries([...wanted.keys()].map(key => {
    const session = sessions.get(key);
    return [key, { status: session?.status ?? "unavailable", endpoint: session?.endpoint }];
  }));
}

async function action(body) {
  const session = sessions.get(body.id);
  if (session?.status !== "connected") throw Error("Source not connected");
  if (body.action === "stop") return session.page.evaluate(() => window.soundscape.stop());
  if (body.action !== "play" || typeof body.file !== "string" ||
      !/^[a-zA-Z0-9_-]{1,80}\.(mp3|wav|ogg|webm|m4a)$/i.test(body.file)) throw Error("Invalid file");
  const path = join(process.env.SOUNDSCAPE_LIBRARY ?? "/sounds", body.file);
  const file = await stat(path);
  if (!file.isFile() || file.size > 24 * 1024 * 1024) throw Error("Sound is unavailable");
  const bytes = (await readFile(path)).toString("base64");
  await session.page.evaluate(({ bytes, loop }) => window.soundscape.play(bytes, loop), { bytes, loop: body.loop === true });
}

const server = createServer(async (request, response) => {
  const authorization = Buffer.from(request.headers.authorization ?? "");
  if (authorization.length !== expected.length || !timingSafeEqual(authorization, expected)) {
    response.writeHead(401).end();
    return;
  }
  if (request.method !== "POST" || !["/sync", "/action"].includes(request.url)) {
    response.writeHead(404).end();
    return;
  }
  try {
    let body = "";
    for await (const chunk of request) {
      body += chunk;
      if (body.length > 8 * 1024 * 1024) throw Error("Request too large");
    }
    const data = JSON.parse(body);
    const result = request.url === "/sync" ? synchronize(data) : (await action(data), {});
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
  } catch { response.writeHead(400).end(); }
});

setInterval(() => { if (Date.now() - lastSync > 30_000 && sessions.size) synchronize([]); }, 5_000).unref();
server.listen(Number(process.env.PORT ?? 8090), "0.0.0.0");
process.on("SIGTERM", async () => {
  server.close();
  await Promise.all([...sessions.values()].map(close));
  await (await browser?.catch(() => undefined))?.close();
  process.exit(0);
});

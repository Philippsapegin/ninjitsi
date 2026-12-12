import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

const MAX_FILE_BYTES = 3 * 1024 * 1024;
const MAX_STORAGE_BYTES = 512 * 1024 * 1024;
const MAX_IMAGES = 4_096;
const MAX_ROOM_IMAGES = 96;
const MAX_CONCURRENT_UPLOADS = 8;
const IMAGE_PATH = /^\/api\/rooms\/([a-z0-9-]{1,80})\/profile-backgrounds(?:\/([a-f0-9]{64}))?$/;
const IMAGE_FILE = /^([a-z0-9-]{1,80})_([a-f0-9]{64})\.(png|jpg|gif|webp)$/;
const mimeTypes = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function imageFormat(bytes) {
  if (bytes.subarray(0, 8).equals(pngHeader)) return "png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "jpg";
  if (/^GIF8[79]a$/.test(bytes.subarray(0, 6).toString("ascii"))) return "gif";
  if (bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
      bytes.subarray(8, 12).toString("ascii") === "WEBP") return "webp";
}

async function readImage(request) {
  if (Number(request.headers["content-length"]) > MAX_FILE_BYTES) return null;
  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_FILE_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

export async function createProfileBackgrounds({ directory, getRoom, verifyAdmission, json }) {
  const images = new Map();
  const roomCounts = new Map();
  const pending = new Map();
  let storedBytes = 0;
  let activeUploads = 0;

  function add(room, key, image) {
    images.set(key, { ...image, room });
    storedBytes += image.size;
    roomCounts.set(room, (roomCounts.get(room) ?? 0) + 1);
  }

  function remove(key) {
    const image = images.get(key);
    if (!image) return;
    images.delete(key);
    storedBytes -= image.size;
    const remaining = roomCounts.get(image.room) - 1;
    if (remaining) roomCounts.set(image.room, remaining);
    else roomCounts.delete(image.room);
  }

  function roomIsLive(code) {
    const room = getRoom(code);
    return room && Date.parse(room.expiresAt) > Date.now();
  }

  async function prune() {
    for (const [key, image] of images) {
      if (roomIsLive(image.room) || pending.has(key)) continue;
      await unlink(image.path).catch(error => { if (error.code !== "ENOENT") throw error; });
      remove(key);
    }
  }

  await mkdir(directory, { recursive: true, mode: 0o700 });
  for (const file of await readdir(directory, { withFileTypes: true })) {
    if (!file.isFile()) continue;
    const path = join(directory, file.name);
    const match = file.name.match(IMAGE_FILE);
    if (!match) {
      if (/^[a-f0-9]{32}\.tmp$/.test(file.name)) await unlink(path);
      continue;
    }
    const [, room, id, format] = match;
    add(room, room + "_" + id, { path, format, size: (await stat(path)).size });
  }
  await prune();

  async function store(code, id, format, bytes) {
    const key = code + "_" + id;
    if (pending.has(key)) return pending.get(key);
    if (images.has(key)) return true;
    if (storedBytes + bytes.length > MAX_STORAGE_BYTES ||
        images.size >= MAX_IMAGES || (roomCounts.get(code) ?? 0) >= MAX_ROOM_IMAGES) return false;

    const path = join(directory, key + "." + format);
    const temporary = join(directory, randomBytes(16).toString("hex") + ".tmp");
    add(code, key, { path, format, size: bytes.length });
    const write = (async () => {
      try {
        await writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
        await rename(temporary, path);
        return true;
      } catch (error) {
        await unlink(temporary).catch(() => {});
        remove(key);
        throw error;
      } finally {
        pending.delete(key);
      }
    })();
    pending.set(key, write);
    return write;
  }

  async function handle(request, response, path) {
    const match = path.match(IMAGE_PATH);
    if (!match) return false;
    const [, code, id] = match;
    const token = request.headers.authorization?.match(/^Bearer (\S{1,2048})$/)?.[1];
    if (!token || !roomIsLive(code) || !verifyAdmission(token, code)) {
      json(response, 401, { error: "A room background admission is required." });
      return true;
    }

    if (id && request.method === "GET") {
      const key = code + "_" + id;
      await pending.get(key);
      const image = images.get(key);
      if (!image) {
        json(response, 404, { error: "Profile background not found." });
        return true;
      }
      response.writeHead(200, {
        "Cache-Control": "private, no-store",
        "Content-Type": mimeTypes[image.format],
        "Content-Length": image.size,
      });
      const stream = createReadStream(image.path);
      stream.on("error", () => response.destroy());
      response.on("close", () => stream.destroy());
      stream.pipe(response);
      return true;
    }

    if (id || request.method !== "POST") {
      json(response, 405, { error: "Method not allowed." });
      return true;
    }
    if (activeUploads >= MAX_CONCURRENT_UPLOADS) {
      json(response, 503, { error: "Profile background uploads are busy." });
      return true;
    }

    activeUploads += 1;
    try {
      const bytes = await readImage(request);
      if (!bytes) {
        response.setHeader("Connection", "close");
        json(response, 413, { error: "Profile background must not exceed 3 MB." });
        return true;
      }
      const format = imageFormat(bytes);
      if (!format || mimeTypes[format] !== request.headers["content-type"]) {
        json(response, 415, { error: "Use a PNG, JPEG, GIF, or WebP profile background." });
        return true;
      }
      if (!roomIsLive(code)) {
        json(response, 401, { error: "The room has expired." });
        return true;
      }
      const asset = createHash("sha256").update(bytes).digest("hex");
      if (!await store(code, asset, format, bytes)) {
        json(response, 507, { error: "Profile background storage is full." });
        return true;
      }
      json(response, 201, { asset });
      return true;
    } finally {
      activeUploads -= 1;
    }
  }

  return { handle, prune };
}

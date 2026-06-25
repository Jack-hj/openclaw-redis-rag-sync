const fs = require("fs");
const path = require("path");
const net = require("net");
require("./load-env");

const CONFIG = {
  host: process.env.REDIS_HOST || "127.0.0.1",
  port: Number(process.env.REDIS_PORT || 6379),
  password: process.env.REDIS_PASSWORD || "",
  sessionsDir: process.env.OPENCLAW_SESSIONS_DIR || path.join(process.env.USERPROFILE || process.env.HOME || ".", ".openclaw", "agents", "main", "sessions"),
  memoryDir: process.env.OPENCLAW_MEMORY_DIR || path.join(process.env.USERPROFILE || process.env.HOME || ".", ".openclaw", "workspace", "memory"),
  statePath: process.env.SYNC_STATE_PATH || path.join(__dirname, "sync-state.json"),
  pollMs: Number(process.env.SYNC_POLL_MS || 5000),
  maxMessageChars: Number(process.env.SYNC_MAX_MESSAGE_CHARS || 12000),
  allowedRoles: new Set((process.env.SYNC_ALLOWED_ROLES || "user,assistant").split(",").map((role) => role.trim()).filter(Boolean)),
};

class RedisClient {
  constructor(host, port, password = "") {
    this.host = host;
    this.port = port;
    this.password = password;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.pending = [];
  }

  async connect() {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: this.host, port: this.port }, resolve);
      socket.once("error", reject);
      socket.on("data", (chunk) => this.onData(chunk));
      socket.on("error", (err) => this.rejectAll(err));
      socket.on("close", () => this.rejectAll(new Error("Redis connection closed")));
      this.socket = socket;
    }).then(async () => {
      if (this.password) await this.command("AUTH", this.password);
    });
  }

  close() {
    if (this.socket) this.socket.end();
  }

  command(...parts) {
    const payload = encodeResp(parts);
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject });
      this.socket.write(payload);
    });
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.pending.length) {
      const parsed = parseResp(this.buffer, 0);
      if (!parsed) return;
      this.buffer = this.buffer.subarray(parsed.offset);
      const next = this.pending.shift();
      if (parsed.error) next.reject(parsed.error);
      else next.resolve(parsed.value);
    }
  }

  rejectAll(err) {
    while (this.pending.length) this.pending.shift().reject(err);
  }
}

function encodeResp(parts) {
  const chunks = [Buffer.from(`*${parts.length}\r\n`)];
  for (const part of parts) {
    const value = part == null ? "" : String(part);
    const buf = Buffer.from(value, "utf8");
    chunks.push(Buffer.from(`$${buf.length}\r\n`), buf, Buffer.from("\r\n"));
  }
  return Buffer.concat(chunks);
}

function parseResp(buffer, offset) {
  if (offset >= buffer.length) return null;
  const type = String.fromCharCode(buffer[offset]);
  const lineEnd = buffer.indexOf("\r\n", offset);
  if (lineEnd === -1) return null;
  const line = buffer.toString("utf8", offset + 1, lineEnd);
  const next = lineEnd + 2;

  if (type === "+") return { value: line, offset: next };
  if (type === "-") return { error: new Error(line), offset: next };
  if (type === ":") return { value: Number(line), offset: next };
  if (type === "$") {
    const len = Number(line);
    if (len === -1) return { value: null, offset: next };
    const end = next + len;
    if (buffer.length < end + 2) return null;
    return { value: buffer.toString("utf8", next, end), offset: end + 2 };
  }
  if (type === "*") {
    const count = Number(line);
    let cursor = next;
    const values = [];
    for (let i = 0; i < count; i++) {
      const item = parseResp(buffer, cursor);
      if (!item) return null;
      values.push(item.value);
      cursor = item.offset;
    }
    return { value: values, offset: cursor };
  }
  return { error: new Error(`Unsupported RESP type: ${type}`), offset: next };
}

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG.statePath, "utf8"));
  } catch {
    return { files: {}, memoryFiles: {} };
  }
}

function saveState(state) {
  fs.writeFileSync(CONFIG.statePath, JSON.stringify(state, null, 2), "utf8");
}

function listFiles(dir, predicate) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .map((name) => path.join(dir, name))
    .filter((file) => fs.statSync(file).isFile() && predicate(file));
}

function loadSessionsMeta() {
  const metaPath = path.join(CONFIG.sessionsDir, "sessions.json");
  try {
    return JSON.parse(fs.readFileSync(metaPath, "utf8"));
  } catch {
    return {};
  }
}

function sessionIdFromPath(file) {
  return path.basename(file).replace(/\.jsonl$/, "");
}

function extractText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((item) => item && item.type === "text")
    .map((item) => {
      return item.text || "";
    })
    .filter(Boolean)
    .join("\n");
}

function truncateText(text) {
  if (text.length <= CONFIG.maxMessageChars) return { text, truncated: false, originalChars: text.length };
  return {
    text: `${text.slice(0, CONFIG.maxMessageChars)}\n[truncated: original ${text.length} chars; full source remains in OpenClaw session file]`,
    truncated: true,
    originalChars: text.length,
  };
}

function normalizeMessage(sessionId, sourceFile, entry) {
  if (!entry || entry.type !== "message" || !entry.message) return null;
  const role = entry.message.role || "unknown";
  if (!CONFIG.allowedRoles.has(role)) return null;
  const extracted = truncateText(extractText(entry.message.content));
  if (!extracted.text) return null;
  return {
    sessionId,
    messageId: entry.id || `${sessionId}:${entry.timestamp}:${role}`,
    parentId: entry.parentId || "",
    timestamp: entry.timestamp || entry.message.timestamp || new Date().toISOString(),
    role,
    text: extracted.text,
    truncated: extracted.truncated,
    originalChars: extracted.originalChars,
    sourceFile,
    rawType: entry.type,
    toolName: entry.message.toolName || "",
  };
}

async function storeSessionMeta(redis, sessionId, meta) {
  const key = `openclaw:session:${sessionId}:meta`;
  await redis.command("SADD", "openclaw:sessions", sessionId);
  await redis.command(
    "HSET",
    key,
    "sessionId", sessionId,
    "sessionKey", meta.sessionKey || "",
    "updatedAt", meta.updatedAt || "",
    "lastInteractionAt", meta.lastInteractionAt || "",
    "channel", meta.lastChannel || meta.deliveryContext?.channel || "",
    "chatType", meta.chatType || "",
    "sessionFile", meta.sessionFile || "",
  );
  if (meta.updatedAt) await redis.command("ZADD", "openclaw:sessions:by_updated", meta.updatedAt, sessionId);
}

async function storeMessage(redis, message) {
  const added = await redis.command("SADD", "openclaw:messages:indexed", message.messageId);
  if (Number(added) !== 1) return false;
  const msgKey = `openclaw:message:${message.messageId}`;
  const payload = JSON.stringify(message);
  await redis.command(
    "HSET",
    msgKey,
    "sessionId", message.sessionId,
    "messageId", message.messageId,
    "parentId", message.parentId,
    "timestamp", message.timestamp,
    "role", message.role,
    "text", message.text,
    "truncated", message.truncated ? "true" : "false",
    "originalChars", message.originalChars,
    "sourceFile", message.sourceFile,
    "toolName", message.toolName,
  );
  await redis.command("RPUSH", `openclaw:session:${message.sessionId}:messages`, payload);
  await redis.command("ZADD", "openclaw:messages:by_time", Date.parse(message.timestamp) || Date.now(), message.messageId);
  await redis.command("SADD", `openclaw:session:${message.sessionId}:message_ids`, message.messageId);
  return true;
}

async function syncSessions(redis, state) {
  const metaByKey = loadSessionsMeta();
  const metaBySessionId = {};
  for (const [sessionKey, meta] of Object.entries(metaByKey)) {
    if (meta?.sessionId) metaBySessionId[meta.sessionId] = { ...meta, sessionKey };
  }

  let imported = 0;
  const files = listFiles(CONFIG.sessionsDir, (file) => /\.jsonl$/.test(file) && !/trajectory|reset/.test(file));
  for (const file of files) {
    const stat = fs.statSync(file);
    const prev = state.files[file] || { offset: 0 };
    const offset = prev.offset > stat.size ? 0 : prev.offset;
    if (offset === stat.size) continue;

    const sessionId = sessionIdFromPath(file);
    await storeSessionMeta(redis, sessionId, metaBySessionId[sessionId] || { sessionFile: file });

    const fd = fs.openSync(file, "r");
    const buffer = Buffer.alloc(stat.size - offset);
    fs.readSync(fd, buffer, 0, buffer.length, offset);
    fs.closeSync(fd);

    const lines = buffer.toString("utf8").split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      try {
        const entry = JSON.parse(line);
        const message = normalizeMessage(sessionId, file, entry);
        if (message && await storeMessage(redis, message)) imported += 1;
      } catch {
        // Ignore partial trailing lines; next poll will retry from the saved offset.
      }
    }
    state.files[file] = { offset: stat.size, mtimeMs: stat.mtimeMs };
  }
  return imported;
}

async function syncMemoryFiles(redis, state) {
  let imported = 0;
  const files = listFiles(CONFIG.memoryDir, (file) => /\.md$/i.test(file));
  for (const file of files) {
    const stat = fs.statSync(file);
    const prev = state.memoryFiles[file];
    if (prev && prev.mtimeMs === stat.mtimeMs && prev.size === stat.size) continue;
    const content = fs.readFileSync(file, "utf8");
    const id = path.basename(file, ".md");
    await redis.command("SADD", "openclaw:memory:files", id);
    await redis.command(
      "HSET",
      `openclaw:memory:${id}`,
      "id", id,
      "path", file,
      "updatedAt", stat.mtimeMs,
      "content", content,
    );
    await redis.command("ZADD", "openclaw:memory:by_updated", Math.floor(stat.mtimeMs), id);
    state.memoryFiles[file] = { mtimeMs: stat.mtimeMs, size: stat.size };
    imported += 1;
  }
  return imported;
}

async function runOnce(redis, state) {
  const messages = await syncSessions(redis, state);
  const memories = await syncMemoryFiles(redis, state);
  await redis.command("HSET", "openclaw:sync:status", "lastRunAt", new Date().toISOString(), "messagesImported", messages, "memoryFilesImported", memories);
  saveState(state);
  return { messages, memories };
}

async function main() {
  const watch = process.argv.includes("--watch");
  const redis = new RedisClient(CONFIG.host, CONFIG.port, CONFIG.password);
  await redis.connect();
  await redis.command("PING");
  const state = loadState();

  const loop = async () => {
    try {
      const result = await runOnce(redis, state);
      console.log(`[${new Date().toISOString()}] synced messages=${result.messages} memoryFiles=${result.memories}`);
    } catch (err) {
      console.error(`[${new Date().toISOString()}] sync failed: ${err.message}`);
    }
  };

  await loop();
  if (!watch) {
    redis.close();
    return;
  }
  setInterval(loop, CONFIG.pollMs);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

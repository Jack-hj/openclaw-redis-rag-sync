const crypto = require("node:crypto");
const net = require("node:net");
const path = require("node:path");
require("./load-env");

const CONFIG = {
  host: process.env.REDIS_HOST || "127.0.0.1",
  port: Number(process.env.REDIS_PORT || 6379),
  password: process.env.REDIS_PASSWORD || "",
  model: process.env.EMBEDDING_MODEL || "Xenova/paraphrase-multilingual-MiniLM-L12-v2",
  cacheDir: process.env.TRANSFORMERS_CACHE || path.join(__dirname, "..", "models", "embedding"),
  chunkChars: Number(process.env.RAG_CHUNK_CHARS || 900),
  chunkOverlap: Number(process.env.RAG_CHUNK_OVERLAP || 150),
};

class RedisClient {
  constructor(host = CONFIG.host, port = CONFIG.port, password = CONFIG.password) {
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

  async hgetall(key) {
    const values = await this.command("HGETALL", key);
    const result = {};
    for (let i = 0; i < values.length; i += 2) result[values[i]] = values[i + 1];
    return result;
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

function stableId(...parts) {
  return crypto.createHash("sha256").update(parts.join("\u001f")).digest("hex").slice(0, 32);
}

function chunkText(text, maxChars = CONFIG.chunkChars, overlap = CONFIG.chunkOverlap) {
  const normalized = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [{ index: 0, text: normalized }];

  const chunks = [];
  let start = 0;
  while (start < normalized.length) {
    let end = Math.min(start + maxChars, normalized.length);
    if (end < normalized.length) {
      const boundary = Math.max(
        normalized.lastIndexOf("\n", end),
        normalized.lastIndexOf("。", end),
        normalized.lastIndexOf(".", end),
        normalized.lastIndexOf("，", end),
        normalized.lastIndexOf(",", end),
      );
      if (boundary > start + Math.floor(maxChars * 0.55)) end = boundary + 1;
    }
    const textPart = normalized.slice(start, end).trim();
    if (textPart) chunks.push({ index: chunks.length, text: textPart });
    if (end >= normalized.length) break;
    start = Math.max(0, end - overlap);
  }
  return chunks;
}

let extractorPromise;

async function getExtractor() {
  if (!extractorPromise) {
    extractorPromise = (async () => {
      const { pipeline, env } = await import("@huggingface/transformers");
      env.cacheDir = CONFIG.cacheDir;
      env.allowLocalModels = true;
      env.allowRemoteModels = true;
      return pipeline("feature-extraction", CONFIG.model, { dtype: "fp32" });
    })();
  }
  return extractorPromise;
}

async function embedText(text) {
  const extractor = await getExtractor();
  const output = await extractor(text, { pooling: "mean", normalize: true });
  return Array.from(output.data);
}

function cosineSimilarity(a, b) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function displayPath(filePath) {
  return filePath ? path.normalize(filePath) : "";
}

module.exports = {
  CONFIG,
  RedisClient,
  chunkText,
  cosineSimilarity,
  displayPath,
  embedText,
  stableId,
};

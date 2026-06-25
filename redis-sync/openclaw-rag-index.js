const {
  CONFIG,
  RedisClient,
  chunkText,
  embedText,
  stableId,
} = require("./rag-common");

function sourceFingerprint(source) {
  return stableId(source.kind, source.id, source.updatedAt || "", source.text || "");
}

async function loadSources(redis) {
  const sources = [];

  const messageIds = await redis.command("SMEMBERS", "openclaw:messages:indexed");
  for (const id of messageIds) {
    const msg = await redis.hgetall(`openclaw:message:${id}`);
    if (!msg.text) continue;
    sources.push({
      kind: "message",
      id,
      text: msg.text,
      role: msg.role || "",
      timestamp: msg.timestamp || "",
      sessionId: msg.sessionId || "",
      sourceFile: msg.sourceFile || "",
      truncated: msg.truncated || "false",
      updatedAt: msg.timestamp || "",
    });
  }

  const memoryIds = await redis.command("SMEMBERS", "openclaw:memory:files");
  for (const id of memoryIds) {
    const memory = await redis.hgetall(`openclaw:memory:${id}`);
    if (!memory.content) continue;
    sources.push({
      kind: "memory",
      id,
      text: memory.content,
      role: "memory",
      timestamp: memory.updatedAt || "",
      sessionId: "",
      sourceFile: memory.path || "",
      truncated: "false",
      updatedAt: memory.updatedAt || "",
    });
  }

  return sources;
}

async function storeChunk(redis, source, chunk, vector) {
  const chunkId = stableId(source.kind, source.id, String(chunk.index), chunk.text);
  await redis.command("SADD", "openclaw:rag:chunks", chunkId);
  await redis.command("SADD", `openclaw:rag:source:${source.kind}:${source.id}:chunks`, chunkId);
  await redis.command(
    "HSET",
    `openclaw:rag:chunk:${chunkId}`,
    "chunkId", chunkId,
    "sourceKind", source.kind,
    "sourceId", source.id,
    "chunkIndex", chunk.index,
    "text", chunk.text,
    "vector", JSON.stringify(vector),
    "model", CONFIG.model,
    "dimension", vector.length,
    "role", source.role,
    "timestamp", source.timestamp,
    "sessionId", source.sessionId,
    "sourceFile", source.sourceFile,
    "truncated", source.truncated,
  );
  if (source.timestamp) {
    await redis.command("ZADD", "openclaw:rag:chunks:by_time", Date.parse(source.timestamp) || Number(source.timestamp) || Date.now(), chunkId);
  }
}

async function main() {
  const force = process.argv.includes("--force");
  const redis = new RedisClient();
  await redis.connect();
  await redis.command("PING");

  const sources = await loadSources(redis);
  let indexedSources = 0;
  let indexedChunks = 0;
  let skippedSources = 0;

  console.log(`model=${CONFIG.model}`);
  console.log(`cache=${CONFIG.cacheDir}`);
  console.log(`sources=${sources.length}`);

  for (const source of sources) {
    const fingerprint = sourceFingerprint(source);
    const sourceKey = `openclaw:rag:source:${source.kind}:${source.id}`;
    const prev = await redis.command("HGET", sourceKey, "fingerprint");
    if (!force && prev === fingerprint) {
      skippedSources += 1;
      continue;
    }

    const oldChunks = await redis.command("SMEMBERS", `${sourceKey}:chunks`);
    for (const chunkId of oldChunks) {
      await redis.command("DEL", `openclaw:rag:chunk:${chunkId}`);
      await redis.command("SREM", "openclaw:rag:chunks", chunkId);
    }
    await redis.command("DEL", `${sourceKey}:chunks`);

    const chunks = chunkText(source.text);
    for (const chunk of chunks) {
      const vector = await embedText(chunk.text);
      await storeChunk(redis, source, chunk, vector);
      indexedChunks += 1;
    }

    await redis.command(
      "HSET",
      sourceKey,
      "fingerprint", fingerprint,
      "sourceKind", source.kind,
      "sourceId", source.id,
      "chunkCount", chunks.length,
      "indexedAt", new Date().toISOString(),
    );
    indexedSources += 1;
    if (indexedSources % 10 === 0) console.log(`indexedSources=${indexedSources} indexedChunks=${indexedChunks}`);
  }

  await redis.command(
    "HSET",
    "openclaw:rag:status",
    "lastIndexedAt", new Date().toISOString(),
    "model", CONFIG.model,
    "cacheDir", CONFIG.cacheDir,
    "sources", sources.length,
    "indexedSources", indexedSources,
    "indexedChunks", indexedChunks,
    "skippedSources", skippedSources,
  );

  console.log(`done indexedSources=${indexedSources} indexedChunks=${indexedChunks} skippedSources=${skippedSources}`);
  redis.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

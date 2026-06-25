const {
  CONFIG,
  RedisClient,
  cosineSimilarity,
  displayPath,
  embedText,
} = require("./rag-common");

function parseArgs(argv) {
  const args = { query: "", topK: 6 };
  const parts = [];
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--top" || argv[i] === "--topK") args.topK = Number(argv[++i] || args.topK);
    else parts.push(argv[i]);
  }
  args.query = parts.join(" ").trim();
  return args;
}

function queryTerms(query) {
  const compact = query.replace(/\s+/g, "");
  const terms = new Set();
  for (const part of query.toLowerCase().split(/[^\p{L}\p{N}_]+/u)) if (part.length >= 2) terms.add(part);
  if (compact.length >= 2 && compact.length <= 16) terms.add(compact.toLowerCase());
  for (let i = 0; i < compact.length - 1; i++) terms.add(compact.slice(i, i + 2).toLowerCase());
  return [...terms];
}

function lexicalScore(query, text) {
  const normalized = String(text || "").toLowerCase();
  const terms = queryTerms(query);
  let hits = 0;
  for (const term of terms) if (normalized.includes(term)) hits += term.length >= 4 ? 2 : 1;
  return terms.length ? Math.min(0.35, hits / terms.length * 0.35) : 0;
}

function trimText(text, max = 900) {
  const normalized = String(text || "").trim();
  if (normalized.length <= max) return normalized;
  return `${normalized.slice(0, max)}\n[chunk trimmed for prompt context]`;
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.query) {
    console.error("Usage: node redis-sync/openclaw-rag-context.js \"你的问题\" [--top 6]");
    process.exit(1);
  }

  const redis = new RedisClient();
  await redis.connect();
  await redis.command("PING");

  const queryVector = await embedText(args.query);
  const chunkIds = await redis.command("SMEMBERS", "openclaw:rag:chunks");
  const results = [];

  for (const chunkId of chunkIds) {
    const chunk = await redis.hgetall(`openclaw:rag:chunk:${chunkId}`);
    if (!chunk.vector || !chunk.text) continue;
    const semantic = cosineSimilarity(queryVector, JSON.parse(chunk.vector));
    const lexical = lexicalScore(args.query, chunk.text);
    results.push({ score: semantic + lexical, semantic, lexical, chunk });
  }

  results.sort((a, b) => b.score - a.score);
  const top = results.slice(0, args.topK);

  console.log("RAG_CONTEXT_BEGIN");
  console.log(`query: ${args.query}`);
  console.log(`model: ${CONFIG.model}`);
  console.log("rule: Use these retrieved snippets as context. If a snippet says truncated=true or exact wording matters, read sourceFile before quoting.");
  console.log("");
  top.forEach((item, index) => {
    const c = item.chunk;
    console.log(`[${index + 1}] score=${item.score.toFixed(4)} semantic=${item.semantic.toFixed(4)} lexical=${item.lexical.toFixed(4)}`);
    console.log(`kind=${c.sourceKind} role=${c.role || ""} time=${c.timestamp || ""}`);
    if (c.sessionId) console.log(`sessionId=${c.sessionId}`);
    console.log(`sourceFile=${displayPath(c.sourceFile)}`);
    console.log(`truncated=${c.truncated || "false"}`);
    console.log("text:");
    console.log(trimText(c.text));
    console.log("");
  });
  console.log("RAG_CONTEXT_END");

  redis.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

const {
  CONFIG,
  RedisClient,
  cosineSimilarity,
  displayPath,
  embedText,
} = require("./rag-common");

function parseArgs(argv) {
  const args = { query: "", topK: 8, minScore: 0 };
  const parts = [];
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--top" || argv[i] === "--topK") {
      args.topK = Number(argv[++i] || args.topK);
    } else if (argv[i] === "--min-score") {
      args.minScore = Number(argv[++i] || args.minScore);
    } else {
      parts.push(argv[i]);
    }
  }
  args.query = parts.join(" ").trim();
  return args;
}

function trimText(text, max = 520) {
  const normalized = String(text || "").replace(/\s+/g, " ").trim();
  if (normalized.length <= max) return normalized;
  return `${normalized.slice(0, max)}...`;
}

function queryTerms(query) {
  const compact = query.replace(/\s+/g, "");
  const terms = new Set();
  for (const part of query.toLowerCase().split(/[^\p{L}\p{N}_]+/u)) {
    if (part.length >= 2) terms.add(part);
  }
  if (compact.length >= 2 && compact.length <= 16) terms.add(compact.toLowerCase());
  for (let i = 0; i < compact.length - 1; i++) {
    const term = compact.slice(i, i + 2).toLowerCase();
    if (/[\p{L}\p{N}]/u.test(term)) terms.add(term);
  }
  return [...terms];
}

function lexicalScore(query, text) {
  const normalized = String(text || "").toLowerCase();
  const terms = queryTerms(query);
  if (!terms.length) return 0;
  let hits = 0;
  for (const term of terms) {
    if (normalized.includes(term)) hits += term.length >= 4 ? 2 : 1;
  }
  return Math.min(0.35, hits / Math.max(terms.length, 1) * 0.35);
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.query) {
    console.error("Usage: node redis-sync/openclaw-rag-search.js \"你的问题\" [--top 8]");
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
    const vector = JSON.parse(chunk.vector);
    const semantic = cosineSimilarity(queryVector, vector);
    const lexical = lexicalScore(args.query, chunk.text);
    const score = semantic + lexical;
    if (score >= args.minScore) results.push({ score, semantic, lexical, chunk });
  }

  results.sort((a, b) => b.score - a.score);
  const top = results.slice(0, args.topK);

  console.log(`query=${args.query}`);
  console.log(`model=${CONFIG.model}`);
  console.log(`searchedChunks=${chunkIds.length}`);
  console.log(`top=${top.length}`);
  console.log("");

  top.forEach((item, index) => {
    const c = item.chunk;
    console.log(`#${index + 1} score=${item.score.toFixed(4)} semantic=${item.semantic.toFixed(4)} lexical=${item.lexical.toFixed(4)} kind=${c.sourceKind} role=${c.role || ""} time=${c.timestamp || ""}`);
    if (c.sessionId) console.log(`sessionId=${c.sessionId}`);
    console.log(`sourceFile=${displayPath(c.sourceFile)}`);
    if (c.truncated === "true") console.log("note=Redis chunk came from a truncated message; read sourceFile for exact full text.");
    console.log(`text=${trimText(c.text)}`);
    console.log("");
  });

  redis.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

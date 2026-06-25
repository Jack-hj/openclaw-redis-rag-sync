const path = require("node:path");
require("./load-env");

const MODEL = process.env.EMBEDDING_MODEL || "Xenova/paraphrase-multilingual-MiniLM-L12-v2";
const CACHE_DIR =
  process.env.TRANSFORMERS_CACHE ||
  path.join(__dirname, "..", "models", "embedding");

async function main() {
  const { pipeline, env } = await import("@huggingface/transformers");

  env.cacheDir = CACHE_DIR;
  env.allowLocalModels = true;
  env.allowRemoteModels = true;

  console.log(`model=${MODEL}`);
  console.log(`cache=${CACHE_DIR}`);
  console.log("downloading or loading local embedding model...");

  const extractor = await pipeline("feature-extraction", MODEL, {
    dtype: "fp32",
  });

  const output = await extractor("测试本地 embedding 是否可用", {
    pooling: "mean",
    normalize: true,
  });

  const vector = Array.from(output.data);
  console.log(`ok dimension=${vector.length}`);
  console.log(`sample=${vector.slice(0, 8).map((value) => value.toFixed(6)).join(",")}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

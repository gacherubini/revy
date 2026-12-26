// Deletes the compile cache OpenClaw left for this installation. gateway.sh turns that cache off (NODE_DISABLE_COMPILE_CACHE) and
// calls this before the gateway starts, so what older starts left goes away too.
//
// OpenClaw 2026.9.6 keeps Node's compile cache in <temp folder>/node-compile-cache/openclaw/<version>/<install> and never cleans it.
// On every start it copies the plugins to a folder with a random name, and Node keys the cache by path: each start leaves files that
// nobody reads again (426 files and 4 MB with 5 plugins, measured on 26 Dec 2026 on Linux, Node 24.22.3). A server had 42,900 files and
// 532 MB after 8 days, and where /tmp is a RAM disk that is memory. The cache saved 1.7 s of a 14.7 s start.
// OpenClaw versions with openclaw/openclaw#157528 clean it by themselves (7 days, 512 MB).
//
// Only the folder of the OpenClaw package this gateway uses goes. Another profile on the same package (a global openclaw) shares it, and
// only starts more slowly once; an OpenClaw installed apart keeps its own.
//
//   node ops/agent/compile-cache.mjs <openclaw binary>
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { pacoteDoOpenclaw } from "./config-validator.mjs";

// The same name openclaw.mjs builds (resolvePackagedCompileCacheDirectory): version, and package.json's date and size.
export function pastaDoCache(pacote, { temporaria = tmpdir() } = {}) {
  const arquivo = join(pacote, "package.json");
  const { version } = JSON.parse(readFileSync(arquivo, "utf8"));
  if (typeof version !== "string" || !/^\d[\w.-]*$/.test(version)) throw new Error("versão do OpenClaw ilegível");
  const { mtimeMs, size } = statSync(arquivo);
  return join(temporaria, "node-compile-cache", "openclaw", version, `${Math.trunc(mtimeMs)}-${size}`);
}

// true if there was something to delete.
export function limparCache(pacote, opcoes) {
  const pasta = pastaDoCache(pacote, opcoes);
  if (!existsSync(pasta)) return false;
  rmSync(pasta, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (limparCache(pacoteDoOpenclaw(process.argv[2]))) console.error("cache de compilação antigo do OpenClaw apagado");
  } catch (e) {
    console.error(`aviso: não limpei o cache de compilação do OpenClaw: ${e.message}`);
  }
}

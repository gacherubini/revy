import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const EXEMPLO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".env.example");

// gateway.sh does `source .env` with set -euo pipefail: an example value with < > or space brings the gateway down.
test(".env.example copiado para .env passa por `source` no bash com set -euo pipefail", () => {
  const r = spawnSync("bash", ["-c", 'set -euo pipefail; source "$1"', "bash", EXEMPLO], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

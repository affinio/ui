#!/usr/bin/env node
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"

const specs = process.argv.slice(2)
if (specs.length === 0) {
  console.error("usage: pnpm run release:verify:published -- @scope/package@version [...]")
  process.exit(2)
}

for (const spec of specs) {
  const match = spec.match(/^(@[^/]+\/[^@]+)@(.+)$/)
  if (!match) fail(`${spec}: expected an exact name@version`)
  const [, packageName, requestedVersion] = match
  const published = spawnSync("npm", ["view", spec, "version", "--json"], { encoding: "utf8" })
  if (published.status !== 0 || published.stdout.trim().replace(/^"|"$/g, "") !== requestedVersion) {
    fail(`${spec}: exact version is not available from the npm registry`)
  }

  const consumerDir = await mkdtemp(join(tmpdir(), "affino-published-esm-"))
  try {
    await writeFile(join(consumerDir, "package.json"), JSON.stringify({
      name: "affino-published-esm-verification",
      private: true,
      type: "module",
    }, null, 2))
    const install = spawnSync("npm", [
      "install", "--ignore-scripts", "--no-audit", "--no-fund", "--no-save", "--package-lock=false", spec,
    ], { cwd: consumerDir, stdio: "inherit" })
    if (install.status !== 0) fail(`${spec}: clean registry installation failed`)

    const runtimeCheck = `
      const name = ${JSON.stringify(packageName)};
      const imported = await import(name);
      if (!imported || typeof imported !== "object") throw new Error("package import returned no module namespace");
      const resolved = import.meta.resolve(name);
      console.log("Node ESM import passed:", name, resolved);
      try {
        const css = import.meta.resolve(name + "/styles.css");
        const { access } = await import("node:fs/promises");
        const { fileURLToPath } = await import("node:url");
        await access(fileURLToPath(css));
        console.log("Published stylesheet export passed:", css);
      } catch (error) {
        if (error?.code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") throw error;
      }
    `
    const runtime = spawnSync(process.execPath, ["--input-type=module", "-e", runtimeCheck], { cwd: consumerDir, stdio: "inherit" })
    if (runtime.status !== 0) fail(`${spec}: clean Node ESM import failed`)
  } finally {
    await rm(consumerDir, { recursive: true, force: true })
  }
}

function fail(message) {
  console.error(`FAIL ${message}`)
  process.exit(1)
}

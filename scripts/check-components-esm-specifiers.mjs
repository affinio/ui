import { access, readFile, readdir } from "node:fs/promises"
import { extname, join, resolve } from "node:path"

const root = resolve(new URL("..", import.meta.url).pathname)
const packagesRoot = join(root, "packages")
const failures = []

for (const packageDirectory of await readdir(packagesRoot, { withFileTypes: true })) {
  if (!packageDirectory.isDirectory()) continue
  const packageDir = join(packagesRoot, packageDirectory.name)
  const manifestPath = join(packageDir, "package.json")
  try { await readFile(manifestPath, "utf8") } catch { continue }
  const dist = join(packageDir, "dist")
  try { await access(dist) } catch { continue }
  for await (const file of walk(dist)) {
    if (extname(file) !== ".js") continue
    if (file.includes(`${join("dist", "__tests__")}`) || /(?:\.test|\.spec)\.js$/.test(file)) continue
    const source = await readFile(file, "utf8")
    for (const match of source.matchAll(/(?:from\s+|import\s*\(\s*)(["'])(\.[^"']+)\1/g)) {
      const specifier = match[2]
      if (!extname(specifier)) failures.push(`${file}: ${specifier}`)
    }
  }
}

if (failures.length) {
  console.error("Component ESM relative specifier gate failed:")
  for (const failure of failures) console.error(`- ${failure}`)
  process.exitCode = 1
} else {
  console.log("component-esm-specifiers-passed (all package dist directories)")
}

async function* walk(directory) {
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch { return }
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name === "__tests__") continue
    const path = join(directory, entry.name)
    if (entry.isDirectory()) yield* walk(path)
    else yield path
  }
}

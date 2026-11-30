import { spawn } from "node:child_process"
import { setTimeout as delay } from "node:timers/promises"

const port = process.env.DIAGRAM_BROWSER_PORT ?? "5188"
const baseUrl = process.env.DIAGRAM_BROWSER_BASE_URL ?? `http://127.0.0.1:${port}`
const readyUrl = `${baseUrl}/diagram/table`
const scripts = [
  "scripts/smoke-diagram-connectors.mjs",
  "scripts/accept-diagram-table.mjs",
  "scripts/smoke-diagram-drag-preview.mjs",
  "scripts/accept-diagram-presentation.mjs",
]

function stopServer(server) {
  if (!server || server.exitCode !== null) return
  if (process.platform === "win32") {
    server.kill("SIGTERM")
  } else {
    try {
      process.kill(-server.pid, "SIGTERM")
    } catch {
      server.kill("SIGTERM")
    }
  }
}

async function runScript(script, env) {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { cwd: process.cwd(), env, stdio: "inherit" })
    child.once("error", reject)
    child.once("exit", (code, signal) => {
      if (code === 0) resolve()
      else reject(new Error(`${script} exited ${signal ? `on ${signal}` : `with code ${code}`}`))
    })
  })
}

async function waitUntilReady(server) {
  const startedAt = Date.now()
  let lastError
  while (Date.now() - startedAt < 15000) {
    if (server.exitCode !== null) throw new Error(`Diagram Vite server exited with code ${server.exitCode}`)
    try {
      if ((await fetch(readyUrl)).ok) return
    } catch (error) {
      lastError = error
    }
    await delay(250)
  }
  throw new Error(`Timed out waiting for ${readyUrl}${lastError ? `: ${lastError}` : ""}`)
}

async function isReady() {
  try {
    return (await fetch(readyUrl)).ok
  } catch {
    return false
  }
}

let server = null

try {
  if (!(await isReady())) {
    server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", port, "--strictPort"], {
      cwd: `${process.cwd()}/packages/demo-vue`,
      detached: process.platform !== "win32",
      stdio: "inherit",
    })
    await waitUntilReady(server)
  }
  const env = {
    ...process.env,
    DIAGRAM_DEMO_URL: baseUrl,
    DIAGRAM_TABLE_URL: `${baseUrl}/diagram/table`,
    DIAGRAM_PRESENTATION_URL: `${baseUrl}/diagram/presentation`,
  }
  for (const script of scripts) await runScript(script, env)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  stopServer(server)
  if (server) {
    await Promise.race([
      new Promise((resolve) => server.once("exit", resolve)),
      delay(3000),
    ])
  }
}

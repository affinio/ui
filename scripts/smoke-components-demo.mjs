import { spawn } from "node:child_process"
import { setTimeout as delay } from "node:timers/promises"
import { chromium } from "@playwright/test"

const baseUrl = process.env.COMPONENT_DEMO_URL ?? "http://127.0.0.1:5174"
const timeoutMs = Number.parseInt(process.env.COMPONENT_DEMO_SERVER_TIMEOUT_MS ?? "15000", 10)

async function stopServer(server) {
  if (process.platform === "win32") {
    server.kill("SIGTERM")
  } else {
    try {
      process.kill(-server.pid, "SIGTERM")
    } catch {
      server.kill("SIGTERM")
    }
  }
  await Promise.race([
    new Promise((resolve) => server.once("exit", resolve)),
    delay(3000),
  ])
}

async function isAvailable() {
  try {
    return (await fetch(`${baseUrl}/dialogs`)).ok
  } catch {
    return false
  }
}

async function startServer() {
  const url = new URL(baseUrl)
  const child = spawn("pnpm", ["--dir", "packages/demo-vue", "dev", "--host", url.hostname, "--port", url.port || "5174", "--strictPort"], {
    cwd: process.cwd(),
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  })
  let output = ""
  child.stdout.on("data", (chunk) => { output += chunk.toString() })
  child.stderr.on("data", (chunk) => { output += chunk.toString() })
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    if (child.exitCode !== null) throw new Error(`demo server exited early\n${output}`)
    if (await isAvailable()) return child
    await delay(250)
  }
  await stopServer(child)
  throw new Error(`timed out waiting for ${baseUrl}\n${output}`)
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

let server = null
let browser = null
try {
  if (!(await isAvailable())) server = await startServer()
  browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })

  await page.goto(`${baseUrl}/dialogs`, { waitUntil: "networkidle" })
  await page.getByRole("button", { name: "Launch primary dialog" }).click()
  await page.getByRole("dialog").waitFor()
  assert(await page.getByRole("dialog").getAttribute("aria-modal") === "true", "dialog must expose aria-modal=true")
  await page.keyboard.press("Escape")
  await page.getByRole("dialog").waitFor({ state: "detached" })

  await page.goto(`${baseUrl}/diagram`, { waitUntil: "networkidle" })
  const canvas = page.locator("svg.diagram-svg")
  await canvas.waitFor()
  const initialRevision = Number(await page.locator(".diagram-stats dd").nth(2).innerText())
  await page.getByRole("button", { name: "Bay 1", exact: true }).click()
  const origin = page.getByTestId("transform-origin-handle")
  await origin.waitFor()
  const originBefore = await origin.getAttribute("cx")
  const originBox = await origin.boundingBox()
  assert(originBox, "transform origin handle must be visible")
  await page.mouse.move(originBox.x + originBox.width / 2, originBox.y + originBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(originBox.x + originBox.width / 2 + 24, originBox.y + originBox.height / 2 + 12)
  await page.mouse.up()
  assert(await origin.getAttribute("cx") !== originBefore, "transform origin did not move")
  await page.getByRole("button", { name: "Rotate 90° clockwise" }).click()
  const selected = page.locator('[data-diagram-id="node-0"][data-selected="true"]')
  await selected.waitFor()
  assert((await selected.getAttribute("transform"))?.includes("rotate(90"), "rotation did not snap to 90 degrees")
  const nextRevision = Number(await page.locator(".diagram-stats dd").nth(2).innerText())
  assert(nextRevision > initialRevision, `diagram revision did not advance: ${initialRevision} -> ${nextRevision}`)
  await page.getByRole("button", { name: "Add rectangle" }).click()
  const radiusHandle = page.getByTestId("corner-radius-handle")
  await radiusHandle.waitFor()
  const radiusBox = await radiusHandle.boundingBox()
  assert(radiusBox, "corner radius handle must be visible")
  await page.mouse.move(radiusBox.x + radiusBox.width / 2, radiusBox.y + radiusBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(radiusBox.x + radiusBox.width / 2 + 18, radiusBox.y + radiusBox.height / 2 + 18)
  await page.mouse.up()
  assert(Number(await radiusHandle.getAttribute("cx")) > 0, "corner radius did not increase")
  const beforeZoom = await page.getByLabel("Zoom level").innerText()
  await page.getByRole("button", { name: "+" }).click()
  assert((await page.getByLabel("Zoom level").innerText()) !== beforeZoom, "diagram zoom control did not update")

  console.log("component-demo-browser-smoke-passed")
} finally {
  await browser?.close()
  if (server) {
    await stopServer(server)
  }
}

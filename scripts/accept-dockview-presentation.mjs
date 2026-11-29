import { spawn } from "node:child_process"
import { mkdir } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"
import { chromium } from "@playwright/test"

const baseUrl = process.env.DOCKVIEW_PRESENTATION_URL ?? "http://127.0.0.1:5176/dockview/split"
const artifactDirectory = process.env.DOCKVIEW_PRESENTATION_ARTIFACTS ?? "packages/demo-vue/artifacts/dockview-split"
await mkdir(artifactDirectory, { recursive: true })
const url = new URL(baseUrl)
const server = spawn("pnpm", ["--dir", "packages/demo-vue", "dev", "--host", url.hostname, "--port", url.port, "--strictPort"], { cwd: process.cwd(), detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] })
let serverOutput = ""
server.stdout.on("data", chunk => { serverOutput += chunk.toString() })
server.stderr.on("data", chunk => { serverOutput += chunk.toString() })
let browser
try {
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error(`Vite exited early\n${serverOutput}`)
    try { if ((await fetch(baseUrl)).ok) break } catch { /* wait for Vite */ }
    await delay(150)
  }
  browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1 })
  await context.tracing.start({ screenshots: true, snapshots: true, sources: true })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const pass = name => console.log(`PASS ${name}`)
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" })
  await page.getByRole("heading", { name: "Resizable workspace foundation" }).waitFor()
  const dock = page.locator('[data-dockview-id="split-playground"]')
  const presentationScreenshot = page.locator(".dock-workspace-layout").filter({ has: dock })
  const group = id => dock.locator(`[data-group-id="${id}"]`)
  const host = id => dock.locator(`.affino-dock-panel-host[data-panel-id="${id}"]`)
  const explorer = group("explorer-group")
  const explorerInput = host("explorer").locator("input")
  await explorerInput.fill("state survives presentation")
  const explorerElement = await explorerInput.evaluate(element => element)
  await page.getByRole("button", { name: "Collapse Explorer to rail", exact: true }).click()
  const rail = await explorer.boundingBox()
  if (!rail || Math.abs(rail.width - 28) > 2 || await explorer.getAttribute("data-collapsed") !== "true") throw new Error(`collapse rail failed: ${JSON.stringify(rail)}`)
  if (await explorerInput.evaluate(element => element) !== explorerElement || await explorerInput.inputValue() !== "state survives presentation") throw new Error("collapsed panel content was replaced")
  pass("collapse preserves stable panel content and preferred sizing")
  await presentationScreenshot.screenshot({ path: `${artifactDirectory}/dv5-collapsed.png` })
  const expand = explorer.getByRole("button", { name: "Expand region explorer-group" })
  await expand.focus(); await page.keyboard.press("Enter")
  const restoredWidth = (await explorer.boundingBox())?.width ?? NaN
  if (Math.abs(restoredWidth - 190) > 2 || await explorer.getAttribute("data-collapsed") !== "false") throw new Error(`expanded size did not recover preference: ${restoredWidth}`)
  if (await page.evaluate(() => document.activeElement?.getAttribute("data-panel-id")) !== "explorer") throw new Error("expand did not restore focus to the active tab")
  pass("keyboard expand restores preferred size and tab focus")
  await page.getByRole("button", { name: "Collapse Explorer to zero", exact: true }).click()
  if (await explorer.getAttribute("data-collapsed") !== "true") throw new Error("zero-size collapse did not commit")
  await page.getByRole("button", { name: "Expand Explorer", exact: true }).click()
  if (await explorer.getAttribute("data-collapsed") !== "false") throw new Error("external control failed to recover zero-size region")
  pass("zero-content collapse remains recoverable through application controls")
  const inspectorInput = host("inspector").locator("input").first()
  await inspectorInput.fill("maximized draft")
  const inspectorElement = await inspectorInput.evaluate(element => element)
  await page.getByRole("button", { name: "Maximize Inspector", exact: true }).click()
  const rootRect = await dock.boundingBox(), maxRect = await group("inspector-group").boundingBox()
  if (!rootRect || !maxRect || Math.abs(rootRect.width - maxRect.width) > 2 || Math.abs(rootRect.height - maxRect.height) > 2 || await explorer.isVisible()) throw new Error(`maximized resolution is inconsistent: ${JSON.stringify({ rootRect, maxRect })}`)
  if (await inspectorInput.evaluate(element => element) !== inspectorElement || await inspectorInput.inputValue() !== "maximized draft") throw new Error("maximization remounted the target")
  if (await dock.locator("[data-split-id]").count() !== 0) throw new Error("splitters remained available while maximized")
  pass("group maximize fills the workspace without remounting contents")
  await presentationScreenshot.screenshot({ path: `${artifactDirectory}/dv5-maximized.png` })
  await page.getByRole("button", { name: "Open panel in maximized group", exact: true }).click()
  if (await host("late-panel").getAttribute("data-panel-group") !== "inspector-group") throw new Error("new panel did not open in the maximized group")
  await page.getByRole("button", { name: "Restore presentation", exact: true }).click()
  if (await host("late-panel").getAttribute("data-panel-group") !== "inspector-group" || await inspectorInput.inputValue() !== "maximized draft") throw new Error("restore discarded a canonical change or panel state")
  pass("restore preserves dynamic canonical changes made while maximized")
  const restricted = group("restricted-group")
  if (!await restricted.getByRole("button", { name: "Collapse region restricted-group" }).isDisabled() || !await restricted.getByRole("button", { name: "Maximize group restricted-group" }).isDisabled()) throw new Error("restricted group controls were enabled")
  pass("non-collapsible and non-maximizable restrictions are reflected accessibly")
  await page.getByRole("button", { name: "Collapse Explorer to rail", exact: true }).click()
  await page.getByTestId("dock-save").click()
  await page.getByTestId("dock-reset").click()
  if (await explorer.getAttribute("data-collapsed") !== "false") throw new Error("reset retained presentation preference")
  await page.getByTestId("dock-restore").click()
  if (await explorer.getAttribute("data-collapsed") !== "true") throw new Error("serialized collapsed preference was not restored")
  pass("versioned persistence stores collapse preference and reset clears it")
  await explorer.getByRole("button", { name: "Expand region explorer-group" }).click()
  const lifecycleBefore = await page.getByTestId("dock-layout-changes").textContent()
  const browserTimings = await page.evaluate(async () => {
    const raf = () => new Promise(resolve => requestAnimationFrame(() => resolve()))
    const measureCycle = async (firstSelector, secondSelector) => {
      const first = [], second = []
      for (let index = 0; index < 20; index++) {
        for (const [selector, values] of [[firstSelector, first], [secondSelector, second]]) {
          const control = document.querySelector(selector)
          if (!(control instanceof HTMLButtonElement)) throw new Error(`Missing control: ${selector}`)
          const start = performance.now(); control.click(); await raf(); await raf(); values.push(performance.now() - start)
        }
      }
      const summary = values => { values.sort((a, b) => a - b); return { iterations: values.length, p50: values[9], p95: values[18], p99: values[19] } }
      return { first: summary(first), second: summary(second) }
    }
    const collapse = await measureCycle('[data-group-id="explorer-group"] [aria-label="Collapse region explorer-group"]', '[data-group-id="explorer-group"] [aria-label="Expand region explorer-group"]')
    const maximize = await measureCycle('[data-group-id="inspector-group"] [aria-label="Maximize group inspector-group"]', '[data-group-id="inspector-group"] [aria-label="Restore workspace presentation"]')
    return { collapse, maximize }
  })
  console.log(`10-panel browser presentation to two animation frames (20 samples/action): collapse ${JSON.stringify(browserTimings.collapse)}, maximize ${JSON.stringify(browserTimings.maximize)} ms`)
  if (browserTimings.collapse.first.iterations !== 20 || browserTimings.maximize.first.iterations !== 20) throw new Error("browser presentation timing sample count was incomplete")
  const lifecycleAfter = await page.getByTestId("dock-layout-changes").textContent()
  if (lifecycleAfter !== lifecycleBefore) throw new Error(`presentation operations changed mount counts: ${lifecycleBefore} -> ${lifecycleAfter}`)
  pass("repeated presentation operations leave panel mount and disposal counts stable")
  await page.getByTestId("dock-reset").click()
  const independent = page.locator('[data-dockview-id="independent-playground"]')
  await independent.getByRole("button", { name: "Maximize group independent-right" }).click()
  if (!await group("inspector-group").isVisible() || await independent.locator('[data-group-id="independent-left"]').isVisible()) throw new Error("independent workspace presentation leaked into the main workspace")
  pass("presentation state remains isolated between workspaces")
  await independent.getByRole("button", { name: "Restore workspace presentation" }).click()
  await presentationScreenshot.screenshot({ path: `${artifactDirectory}/dv5-restored.png` })
  await context.tracing.stop({ path: `${artifactDirectory}/dv5-presentation-trace.zip` })
  await context.close()
  console.log(`Chromium DV5 presentation checks passed; artifacts: ${artifactDirectory}`)
} finally {
  await browser?.close()
  try { if (process.platform !== "win32" && server.pid) process.kill(-server.pid, "SIGTERM"); else server.kill("SIGTERM") } catch { /* server already exited */ }
  if (server.connected) server.disconnect()
}

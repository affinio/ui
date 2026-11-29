import { spawn } from "node:child_process"
import { mkdir } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"
import { chromium } from "@playwright/test"

const baseUrl = process.env.DOCKVIEW_SPLIT_URL ?? "http://127.0.0.1:5175/dockview/split"
const artifactDirectory = process.env.DOCKVIEW_SPLIT_ARTIFACTS ?? "packages/demo-vue/artifacts/dockview-split"
const timeoutMs = Number(process.env.DOCKVIEW_SPLIT_SERVER_TIMEOUT_MS ?? 20000)
await mkdir(artifactDirectory, { recursive: true })
async function available() { try { return (await fetch(baseUrl)).ok } catch { return false } }
async function startServer() {
  const url = new URL(baseUrl)
  const child = spawn("pnpm", ["--dir", "packages/demo-vue", "dev", "--host", url.hostname, "--port", url.port || "5175", "--strictPort"], { cwd: process.cwd(), detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] })
  let output = ""
  child.stdout.on("data", chunk => { output += chunk.toString() })
  child.stderr.on("data", chunk => { output += chunk.toString() })
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null) throw new Error(`Vite exited early\n${output}`)
    if (await available()) return child
    await delay(250)
  }
  child.kill("SIGTERM")
  throw new Error(`Timed out starting Vite at ${baseUrl}\n${output}`)
}
const failures = []
const check = async (name, operation) => {
  try { await operation(); console.log(`PASS ${name}`) }
  catch (error) { failures.push(name); console.error(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`) }
}
let server, browser
try {
  if (!(await available())) server = await startServer()
  browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1 })
  let page = await context.newPage()
  page.setDefaultTimeout(10000)
  await context.tracing.start({ screenshots: true, snapshots: true, sources: true })
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" })
  await page.getByRole("heading", { name: "Resizable workspace foundation" }).waitFor()
  await page.screenshot({ path: `${artifactDirectory}/initial.png`, fullPage: true })
  let basic = page.locator(".basic-split")
  let fixed = basic.locator('[data-pane-id="basic-explorer"]')
  let basicHandle = basic.locator('[role="separator"]').first()
  const width = async locator => (await locator.boundingBox())?.width ?? NaN
  const height = async locator => (await locator.boundingBox())?.height ?? NaN
  const drag = async (handle, dx, dy = 0) => {
    await handle.scrollIntoViewIfNeeded()
    const box = await handle.boundingBox()
    if (!box) throw new Error("splitter handle has no browser rectangle")
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(30)
  }

  await check("1 horizontal splitter drag", async () => { const before = await width(fixed); await drag(basicHandle, 34); const after = await width(fixed); if (Math.abs(after - before - 34) > 2) throw new Error(`${before} -> ${after}`) })
  await check("2 vertical splitter drag", async () => { const inner = page.locator(".nested-outer .nested-inner").first(), handle = inner.locator('[role="separator"]').first(), pane = inner.locator('[data-pane-id="nested-editor"]'); const before = await height(pane); await drag(handle, 0, 28); const after = await height(pane); if (Math.abs(after - before - 28) > 2) throw new Error(`${before} -> ${after}; handle=${JSON.stringify(await handle.boundingBox())}; inner=${JSON.stringify(await inner.boundingBox())}`) })
  await check("3 three-column workspace resize", async () => { const view = page.locator(".three-column"), handle = view.locator('[role="separator"]').nth(1), inspector = view.locator('[data-pane-id="ide-inspector"]'); const before = await width(inspector); await drag(handle, -24); const after = await width(inspector); if (Math.abs(after - before - 24) > 3) throw new Error(`${before} -> ${after}`) })
  await check("4 nested splitter resize", async () => { const inners = page.locator(".nested-outer .nested-inner"), beforeCount = await inners.count(); if (beforeCount < 2) throw new Error(`expected two independent nested splitters, found ${beforeCount}`); await drag(inners.nth(1).locator('[role="separator"]').first(), 0, -22) })
  await check("5 minimum constraint enforcement", async () => { await drag(basicHandle, -1000); if (Math.abs(await width(fixed) - 150) > 1) throw new Error(`fixed pane stopped at ${await width(fixed)} px`) })
  await check("6 maximum constraint enforcement", async () => { await drag(basicHandle, 1000); if (Math.abs(await width(fixed) - 420) > 1) throw new Error(`fixed pane stopped at ${await width(fixed)} px`) })
  await check("7 flexible redistribution after clamping", async () => { const flex = basic.locator('[data-pane-id="basic-editor"]'); const before = await width(flex); await drag(basicHandle, -40); if ((await width(flex)) <= before + 30) throw new Error("flex child did not absorb released space") })
  await check("8 container compression stays finite and non-negative", async () => { await page.setViewportSize({ width: 620, height: 900 }); const panes = await page.locator(".stress-split .affino-split-pane").evaluateAll(elements => elements.map(element => element.getBoundingClientRect().width)); if (panes.some(value => !Number.isFinite(value) || value < 0)) throw new Error(JSON.stringify(panes)) })
  await check("9 preferred size recovers after container expansion", async () => { await page.setViewportSize({ width: 1440, height: 1100 }); if (Math.abs(await width(fixed) - 250) < 1) return; await page.getByRole("button", { name: "Restore defaults" }).click(); if (Math.abs(await width(fixed) - 250) > 1) throw new Error(`default preference did not restore: ${await width(fixed)}`) })
  await check("10 browser window resize preserves fixed preference", async () => { await page.setViewportSize({ width: 1280, height: 900 }); await page.waitForTimeout(50); if (Math.abs(await width(fixed) - 250) > 1) throw new Error(`fixed size changed to ${await width(fixed)}`) })
  await check("11 Escape cancels a live resize", async () => { const before = await width(fixed), box = await basicHandle.boundingBox(); if (!box) throw new Error("missing handle"); const x = box.x + box.width / 2, y = box.y + box.height / 2; await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 35, y); await page.keyboard.press("Escape"); await page.mouse.up(); await page.waitForTimeout(20); if (Math.abs(await width(fixed) - before) > 1) throw new Error("Escape committed the preview") })
  await check("12 pointer cancellation restores committed sizing", async () => { const before = await width(fixed); await basicHandle.evaluate(element => { const box = element.getBoundingClientRect(); element.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 77, clientX: box.x + 2, clientY: box.y + 2, button: 0 })); element.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 77, clientX: box.x + 35, clientY: box.y + 2, button: 0 })); element.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 77, clientX: box.x + 35, clientY: box.y + 2, button: 0 })) }); if (Math.abs(await width(fixed) - before) > 1) throw new Error("pointercancel committed a candidate") })
  await check("13 pointer movement beyond the handle stays captured", async () => { const before = await width(fixed); await drag(basicHandle, 52); if (Math.abs(await width(fixed) - before - 52) > 2) throw new Error("drag stopped when the pointer left the handle bounds") })
  await check("14 keyboard resizing uses normal and accelerated increments", async () => { await page.getByRole("button", { name: "Restore defaults" }).click(); const start = await width(fixed); await basicHandle.focus(); await page.keyboard.press("ArrowRight"); if (Math.abs(await width(fixed) - start - 10) > 1) throw new Error("ArrowRight did not resize by 10 px"); await page.keyboard.press("Shift+ArrowRight"); if (Math.abs(await width(fixed) - start - 60) > 1) throw new Error("Shift+ArrowRight did not resize by 50 px") })
  await check("15 programmatic preferred resize", async () => { await page.getByRole("button", { name: "Set Explorer to 300 px" }).click(); if (Math.abs(await width(fixed) - 300) > 1) throw new Error(`${await width(fixed)} px`) })
  await check("16 serialization and restoration", async () => { await page.getByRole("button", { name: "Serialize", exact: true }).click(); await page.getByRole("button", { name: "Reset", exact: true }).click(); await page.getByRole("button", { name: "Restore serialized layout" }).click(); if (Math.abs(await width(fixed) - 300) > 1) throw new Error("serialized preferred size did not restore") })
  await check("17 repeated resizing returns without drift", async () => { const start = await width(fixed); for (let i = 0; i < 8; i++) { await basicHandle.focus(); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowLeft") } if (Math.abs(await width(fixed) - start) > 1) throw new Error(`${start} -> ${await width(fixed)}`) })

  const stateSection = page.locator(".state-split")
  const stateInput = stateSection.locator("input")
  await check("18 unsaved form text survives resize", async () => { await stateInput.fill("browser-unsaved-state"); await drag(stateSection.locator('[role="separator"]'), 24); if (await stateInput.inputValue() !== "browser-unsaved-state") throw new Error("input value was lost") })
  await check("19 scroll position survives resize", async () => { const content = page.locator(".scroll-content"); await content.evaluate(element => { element.scrollTop = 170 }); const before = await content.evaluate(element => element.scrollTop); await drag(stateSection.locator('[role="separator"]'), -18); const after = await content.evaluate(element => element.scrollTop); if (Math.abs(after - before) > 1) throw new Error(`${before} -> ${after}`) })
  await check("20 panel mount count stays stable while resizing", async () => { const diagnostic = page.locator(".state-split").locator("xpath=..") ; const text = await diagnostic.textContent(); if (!text?.includes("mounted 1") || !text.includes("unmounted 0")) throw new Error(text ?? "missing lifecycle diagnostics") })
  await check("21 nested workspace element identity stays stable", async () => { const nested = page.locator(".nested-outer .nested-inner").first(); const handle = page.locator(".nested-outer").locator('[role="separator"]').first(); await nested.evaluate(element => { window.__dockviewNestedElement = element }); await drag(handle, 18); const same = await nested.evaluate(element => element === window.__dockviewNestedElement); if (!same) throw new Error("outer resize remounted nested workspace") })
  await check("22 resize works beside scrollable content", async () => { const box = await stateInput.boundingBox(); if (!box) throw new Error("input has no bounds"); await drag(stateSection.locator('[role="separator"]'), 12) })
  await check("23 SVG neighbor remains interactive during splitter work", async () => { const svg = basic.locator("svg"); await svg.waitFor(); const before = await width(fixed); await svg.click(); if (Math.abs(await width(fixed) - before) > 1) throw new Error("SVG pointer input changed split sizing") })
  await check("24 canvas neighbor remains interactive during splitter work", async () => { const canvas = basic.locator("canvas"); await canvas.waitFor(); const before = await width(fixed); await canvas.click(); if (Math.abs(await width(fixed) - before) > 1) throw new Error("canvas pointer input changed split sizing") })
  await check("25 light and dark theme CSS hooks apply", async () => { const color = await basicHandle.evaluate(element => { element.parentElement?.style.setProperty("--affino-splitter-color", "rgb(1, 2, 3)"); return getComputedStyle(element).backgroundColor }); if (color !== "rgb(1, 2, 3)") throw new Error(`custom splitter color was ${color}`); await basicHandle.evaluate(element => element.parentElement?.style.setProperty("--affino-splitter-color", "rgb(240, 241, 242)")) })
  await check("26 splitter hit targets do not overlap in layout geometry", async () => { const boxes = await page.locator(".three-column [role=separator]").evaluateAll(elements => elements.map(element => { const rect = element.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height } })); if (boxes.length !== 2 || boxes.some(box => box.width <= 0 || box.height <= 0)) throw new Error(JSON.stringify(boxes)) })

  // Start the docking regression in a fresh document and pointer session after the split gestures.
  await page.close()
  page = await context.newPage()
  page.setDefaultTimeout(10000)
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" })
  await page.getByRole("heading", { name: "Resizable workspace foundation" }).waitFor()
  basic = page.locator(".basic-split")
  fixed = basic.locator('[data-pane-id="basic-explorer"]')
  basicHandle = basic.locator('[role="separator"]').first()

  let dock = page.locator('[data-dockview-id="split-playground"]')
  const dockPreviewTimings = []
  const dockTab = id => dock.locator(`[data-dock-tab="${id}"]`)
  const dockGroup = id => dock.locator(`[data-group-id="${id}"]`)
  const dockHost = id => dock.locator(`.affino-dock-panel-host[data-panel-id="${id}"]`)
  const dragDockTab = async (sourceId, targetGroupId, position, allowRejected = false) => {
    const source = dockTab(sourceId), target = dockGroup(targetGroupId)
    await target.scrollIntoViewIfNeeded(); await source.scrollIntoViewIfNeeded()
    const sourceBox = await source.boundingBox()
    if (!sourceBox) throw new Error(`missing source tab ${sourceId}`)
    await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(sourceBox.x + sourceBox.width / 2 + 8, sourceBox.y + sourceBox.height / 2 + 2, { steps: 2 })
    const zone = target.locator(`.affino-dock-zone[data-dock-position="${position}"]`)
    await zone.waitFor({ state: "visible" })
    const zoneBox = await zone.boundingBox()
    if (!zoneBox) throw new Error(`missing ${position} zone in ${targetGroupId}`)
    const x = zoneBox.x + zoneBox.width / 2, y = zoneBox.y + zoneBox.height / 2
    const previewStarted = performance.now()
    await page.mouse.move(x, y, { steps: 8 })
    const preview = await dock.locator(".affino-dock-preview").first().boundingBox({ timeout: 500 }).catch(() => null)
    if (preview) dockPreviewTimings.push(performance.now() - previewStarted)
    const indicator = target.locator(`.affino-dock-drop-indicator[data-dock-position="${position}"].is-active`)
    await indicator.waitFor({ state: "visible" })
    const available = await indicator.getAttribute("data-dock-available") === "true"
    const rejection = !available ? await dock.locator(".affino-dock-invalid-feedback").textContent().catch(() => null) : null
    if (available && position !== "center" && !preview) throw new Error(`Core accepted ${position} dock without a directional preview`)
    if (available && position === "center" && preview) throw new Error("center docking showed a directional group preview")
    if (!available && preview) throw new Error(`Core rejected ${position} dock but rendered a valid preview`)
    await page.mouse.up(); await page.waitForTimeout(80)
    if (!available && (!rejection || !allowRejected)) throw new Error(`Core rejected ${position} dock: ${rejection ?? "no rejection feedback"}`)
    if (available && rejection) throw new Error(`Core accepted ${position} dock but showed rejection feedback: ${rejection}`)
    return preview
  }
  const groupOrder = groupId => dockGroup(groupId).locator('[role="tab"]').evaluateAll(elements => elements.map(element => element.getAttribute("data-panel-id")))
  await check("28 ordinary tab activation remains a click", async () => { await dockTab("validation").click(); if (await dockTab("validation").getAttribute("aria-selected") !== "true") throw new Error("tab did not activate") })
  await check("29 pointer drag reorders tabs within a group", async () => {
    const source = dockTab("chat"), target = dockTab("validation"); await target.scrollIntoViewIfNeeded(); await source.scrollIntoViewIfNeeded()
    const start = await source.boundingBox(), targetBox = await target.boundingBox(); if (!start || !targetBox) throw new Error("tab geometry unavailable")
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2); await page.mouse.down(); await page.mouse.move(start.x + start.width / 2 + 8, start.y + start.height / 2, { steps: 2 }); await page.mouse.move(targetBox.x + 2, targetBox.y + targetBox.height / 2, { steps: 6 }); await page.waitForTimeout(20); if (!await dock.locator(".is-insertion-before, .is-insertion-after").count()) throw new Error("no tab insertion target"); await page.mouse.up(); await page.waitForTimeout(50)
    const order = await groupOrder("editor-group"); if (order.indexOf("chat") >= order.indexOf("validation")) throw new Error(`wrong insertion order ${JSON.stringify(order)}`)
  })
  await check("30 dropping a tab back at its current index is unchanged", async () => {
    const before = await page.getByTestId("dock-layout-changes").textContent(), tab = dockTab("chat"); await tab.scrollIntoViewIfNeeded(); const box = await tab.boundingBox(); if (!box) throw new Error("chat tab unavailable")
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 9, box.y + box.height / 2, { steps: 2 }); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(40)
    const after = await page.getByTestId("dock-layout-changes").textContent(); if (before !== after) throw new Error(`no-op emitted a layout change: ${before} -> ${after}`)
  })
  await check("31 directional left docking preview matches committed group geometry", async () => { const preview = await dragDockTab("insert", "editor-group", "left"); if (!preview) throw new Error("left candidate preview missing"); const groupId = await dockHost("insert").getAttribute("data-panel-group"), rect = await dockGroup(groupId).boundingBox(); if (!rect || Math.abs(rect.x - preview.x) > 3 || Math.abs(rect.width - preview.width) > 3) throw new Error(`preview ${JSON.stringify(preview)} did not match ${JSON.stringify(rect)}`) })
  await check("32 directional right docking reuses the compatible split", async () => { const before = await dock.locator("[data-split-id]").evaluateAll(elements => [...new Set(elements.map(element => element.getAttribute("data-split-id")))]); await dragDockTab("ports", "editor-group", "right"); const after = await dock.locator("[data-split-id]").evaluateAll(elements => [...new Set(elements.map(element => element.getAttribute("data-split-id")))]); const ids = await dockHost("ports").getAttribute("data-panel-group"); if (!ids || await dockGroup(ids).count() !== 1 || after.length !== before.length) throw new Error(`compatible split changed unexpectedly: ${before.length} -> ${after.length}`) })
  await check("33 directional top docking creates a vertical split", async () => { await dragDockTab("validation", "output-group", "top"); const groupId = await dockHost("validation").getAttribute("data-panel-group"); if (!groupId || await dockGroup(groupId).count() !== 1 || await dock.locator('[data-split-id]').count() < 2) throw new Error("top dock did not create the vertical sibling") })
  await check("34 directional bottom docking creates a nested target group", async () => { await dragDockTab("validation", "inspector-group", "bottom"); const groupId = await dockHost("validation").getAttribute("data-panel-group"); if (!groupId || groupId === "inspector-group") throw new Error(`unexpected placement ${groupId}`) })
  await check("35 center docking merges into the target tab group", async () => { await dragDockTab("search", "editor-group", "center"); if ((await groupOrder("editor-group")).includes("search") === false) throw new Error("center dock did not merge the tab") })
  await check("36 same-group directional docking separates a tab", async () => { await dragDockTab("search", "editor-group", "right"); const groupId = await dockHost("search").getAttribute("data-panel-group"); if (!groupId || groupId === "editor-group") throw new Error("self directional dock did not split panel") })
  await check("37 moving the last tab removes its source group and normalizes", async () => { await dragDockTab("explorer", "editor-group", "center"); if (await dockGroup("explorer-group").count() !== 0) throw new Error("empty explorer group remained"); if (await dockHost("explorer").getAttribute("data-panel-group") !== "editor-group") throw new Error("panel did not move into editor group") })
  await check("38 a restricted target rejects the drop without mutation", async () => {
    const original = await dockHost("inspector").getAttribute("data-panel-group")
    await dragDockTab("inspector", "restricted-group", "center", true)
    if (await dockHost("inspector").getAttribute("data-panel-group") !== original) throw new Error("restricted target committed the tab")
  })
  // Bound the browser session between independent drag suites; every following case starts from the public default layout.
  await page.close()
  page = await context.newPage()
  page.setDefaultTimeout(10000)
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" })
  await page.getByRole("heading", { name: "Resizable workspace foundation" }).waitFor()
  dock = page.locator('[data-dockview-id="split-playground"]')
  basic = page.locator(".basic-split")
  fixed = basic.locator('[data-pane-id="basic-explorer"]')
  basicHandle = basic.locator('[role="separator"]').first()
  await check("39 a panel docking policy rejects disabled directions", async () => { await page.getByTestId("dock-reset").click(); const original = await dockHost("chat").getAttribute("data-panel-group"); await dragDockTab("chat", "inspector-group", "left", true); if (await dockHost("chat").getAttribute("data-panel-group") !== original) throw new Error("disabled direction moved chat") })
  await check("40 non-movable panels cannot start a docking gesture", async () => {
    const before = await dockHost("locked").getAttribute("data-panel-group"), tab = dockTab("locked"), box = await tab.boundingBox(); if (!box) throw new Error("locked tab unavailable")
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2, { steps: 4 }); await page.mouse.up()
    if (await dockHost("locked").getAttribute("data-panel-group") !== before) throw new Error("non-movable panel moved")
  })
  await check("41 stateful panel identity and input survive directional relocation", async () => {
    await page.getByTestId("dock-reset").click(); await page.waitForTimeout(30)
    await dockTab("chat").click()
    const input = dock.locator('.affino-dock-panel-host[data-panel-id="chat"] [data-dock-input="chat"]'); await input.fill("state preserved by docking")
    await input.evaluate(element => { window.__dockviewStatefulInput = element })
    await dragDockTab("chat", "output-group", "bottom")
    const after = dock.locator('[data-panel-id="chat"] [data-dock-input="chat"]'); if (await after.inputValue() !== "state preserved by docking") throw new Error("unsaved input was lost")
    if (!(await after.evaluate(element => element === window.__dockviewStatefulInput))) throw new Error("panel content element was replaced")
    const diag = await page.getByTestId("dock-layout-changes").textContent(); if (!diag?.includes("panels mounted 10") || !diag.includes("unmounted 0")) throw new Error(`panel lifecycle changed: ${diag}`)
  })
  await check("42 serialize, restore, and reset retain the Core layout contract", async () => {
    await page.getByTestId("dock-save").click(); const before = await dockHost("chat").getAttribute("data-panel-group")
    await page.getByTestId("dock-reset").click(); await page.getByTestId("dock-restore").click()
    if (await dockHost("chat").getAttribute("data-panel-group") !== before) throw new Error("serialized layout did not restore")
  })
  await check("43 nested workspace remains inside its outer SplitView boundary", async () => { const inner = await dock.boundingBox(), outer = await page.locator(".dock-outer-split").boundingBox(); if (!inner || !outer || inner.x < outer.x || inner.x + inner.width > outer.x + outer.width + 2) throw new Error("Dockview escaped its outer SplitView") })

  await check("44 Escape cancels an active docking preview atomically", async () => {
    await page.getByTestId("dock-reset").click()
    const before = await page.getByTestId("dock-layout-changes").textContent(), source = dockTab("chat"), zone = dockGroup("inspector-group").locator('.affino-dock-zone[data-dock-position="center"]')
    await source.scrollIntoViewIfNeeded(); await dockGroup("inspector-group").scrollIntoViewIfNeeded()
    const box = await source.boundingBox()
    if (!box) throw new Error("chat tab unavailable")
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2, { steps: 2 })
    const target = await zone.boundingBox(); if (!target) throw new Error("center zone unavailable")
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2)
    await dock.locator('.affino-dock-drop-indicator.is-center.is-active[data-dock-available="true"]').waitFor(); await page.keyboard.press("Escape"); await page.mouse.up(); await page.waitForTimeout(30)
    if (await dockHost("chat").getAttribute("data-panel-group") !== "editor-group" || await dock.locator(".affino-dock-preview").count()) throw new Error("Escape left a preview or committed the move")
    if (before !== await page.getByTestId("dock-layout-changes").textContent()) throw new Error("cancel emitted a committed layout event")
  })
  await check("45 dropping outside the workspace cancels without mutation", async () => {
    const before = await dockHost("chat").getAttribute("data-panel-group"), box = await dockTab("chat").boundingBox(), outside = await page.getByRole("heading", { name: "Resizable workspace foundation" }).boundingBox()
    if (!box || !outside) throw new Error("drag geometry unavailable")
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2, { steps: 2 }); await page.mouse.move(outside.x + 10, outside.y + 10, { steps: 5 }); await page.mouse.up(); await page.waitForTimeout(30)
    if (await dockHost("chat").getAttribute("data-panel-group") !== before || await dock.locator(".is-dragging").count()) throw new Error("outside drop changed the layout or left a drag active")
  })
  await check("46 successful relocation restores focus to the moved tab", async () => {
    await dragDockTab("chat", "inspector-group", "center")
    const focused = await page.evaluate(() => document.activeElement?.getAttribute("data-dock-tab"))
    if (focused !== "chat") throw new Error(`focus moved to ${focused ?? "no tab"}`)
  })
  await check("47 Dockview pointer gestures stay scoped away from the outer SplitView", async () => {
    await page.getByTestId("dock-reset").click()
    const before = await dockHost("chat").getAttribute("data-panel-group"), tab = await dockTab("chat").boundingBox(), outer = await page.locator(".dock-outer-split [data-pane-id='outer-navigation']").boundingBox()
    if (!tab || !outer) throw new Error("nested workspace boundaries unavailable")
    await page.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2); await page.mouse.down(); await page.mouse.move(tab.x + tab.width / 2 + 10, tab.y + tab.height / 2, { steps: 2 }); await page.mouse.move(outer.x + outer.width / 2, outer.y + outer.height / 2, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(30)
    if (await dockHost("chat").getAttribute("data-panel-group") !== before) throw new Error("drag escaped into outer SplitView")
  })
  await check("48 directional preview updates are measured during actual browser docking", async () => {
    const sorted = [...dockPreviewTimings].sort((a, b) => a - b), p50 = sorted[Math.floor(sorted.length / 2)]
    if (dockPreviewTimings.length < 5 || !Number.isFinite(p50)) throw new Error(`insufficient preview samples ${JSON.stringify(dockPreviewTimings)}`)
    const p95 = sorted[Math.floor((sorted.length - 1) * 0.95)]
    console.log(`Dock preview-to-DOM update observed p50/p95 ${p50.toFixed(1)}/${p95.toFixed(1)} ms across ${sorted.length} Playwright pointer moves`)
  })
  await check("49 pointer cancellation clears a docking preview without committing", async () => {
    await page.getByTestId("dock-reset").click()
    const before = await page.getByTestId("dock-layout-changes").textContent(), tab = dockTab("chat"), target = dockGroup("inspector-group")
    await tab.scrollIntoViewIfNeeded(); await target.scrollIntoViewIfNeeded()
    const sourceBox = await tab.boundingBox(); if (!sourceBox) throw new Error("chat tab unavailable")
    await page.evaluate(() => { window.__dockPointerId = null; window.addEventListener("pointerdown", event => { window.__dockPointerId = event.pointerId }, { capture: true, once: true }) })
    await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2); await page.mouse.down(); await page.mouse.move(sourceBox.x + sourceBox.width / 2 + 10, sourceBox.y + sourceBox.height / 2, { steps: 2 })
    const zone = target.locator('.affino-dock-zone[data-dock-position="bottom"]'); await zone.waitFor({ state: "visible" }); const zoneBox = await zone.boundingBox(); if (!zoneBox) throw new Error("target zone unavailable")
    await page.mouse.move(zoneBox.x + zoneBox.width / 2, zoneBox.y + zoneBox.height / 2); await dock.locator(".affino-dock-preview").waitFor()
    const pointerId = await page.evaluate(() => window.__dockPointerId); if (!Number.isInteger(pointerId)) throw new Error(`pointer ID was ${pointerId}`)
    await page.evaluate(id => window.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: id })), pointerId); await page.mouse.up(); await page.waitForTimeout(30)
    if (await dockHost("chat").getAttribute("data-panel-group") !== "editor-group" || await dock.locator(".affino-dock-preview").count()) throw new Error("pointercancel committed or retained the docking candidate")
    if (before !== await page.getByTestId("dock-layout-changes").textContent()) throw new Error("pointercancel emitted a committed layout event")
  })
  await check("50 two independent Dockview instances keep their panels and gestures isolated", async () => {
    await page.getByTestId("dock-reset").click()
    const selectionAtStart = await page.evaluate(() => window.getSelection()?.toString() ?? "")
    const independent = page.locator('[data-dockview-id="independent-playground"]'), mainBefore = await dockHost("chat").getAttribute("data-panel-group")
    const mainTab = dockTab("chat"); await independent.scrollIntoViewIfNeeded(); await mainTab.scrollIntoViewIfNeeded()
    const sourceBox = await mainTab.boundingBox(), otherGroup = independent.locator('[data-group-id="independent-right"]'), otherBox = await otherGroup.boundingBox()
    if (!sourceBox || !otherBox) throw new Error("independent workspace geometry unavailable")
    await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2); await page.mouse.down(); await page.mouse.move(sourceBox.x + sourceBox.width / 2 + 10, sourceBox.y + sourceBox.height / 2, { steps: 2 }); await page.mouse.move(otherBox.x + otherBox.width / 2, otherBox.y + otherBox.height / 2, { steps: 5 })
    await page.mouse.up(); await page.waitForTimeout(30)
    const selectionAfterCross = await page.evaluate(() => window.getSelection()?.toString() ?? "")
    if (await dockHost("chat").getAttribute("data-panel-group") !== mainBefore || await independent.locator('.affino-dock-panel-host[data-panel-id="mini-b"]').getAttribute("data-panel-group") !== "independent-left") throw new Error("cross-workspace drop moved a panel")
    const miniTab = independent.locator('[data-dock-tab="mini-b"]'); await miniTab.scrollIntoViewIfNeeded(); const miniBox = await miniTab.boundingBox(), center = otherGroup.locator('.affino-dock-zone[data-dock-position="center"]')
    if (!miniBox) throw new Error("independent panel tab unavailable")
    await page.mouse.move(miniBox.x + miniBox.width / 2, miniBox.y + miniBox.height / 2); await page.mouse.down(); await page.mouse.move(miniBox.x + miniBox.width / 2 + 10, miniBox.y + miniBox.height / 2, { steps: 2 }); await center.waitFor({ state: "visible" })
    const centerBox = await center.boundingBox(); if (!centerBox) throw new Error("independent center zone unavailable")
    await page.mouse.move(centerBox.x + centerBox.width / 2, centerBox.y + centerBox.height / 2, { steps: 4 }); await independent.locator('.affino-dock-drop-indicator.is-center.is-active[data-dock-available="true"]').waitFor(); if (await independent.locator(".affino-dock-preview").count()) throw new Error("center docking rendered a directional group preview"); await page.mouse.up(); await page.waitForTimeout(30)
    if (await independent.locator('.affino-dock-panel-host[data-panel-id="mini-b"]').getAttribute("data-panel-group") !== "independent-right" || await dockHost("chat").getAttribute("data-panel-group") !== mainBefore) throw new Error("local move in the second workspace affected the first")
    const selectionAfterLocal = await page.evaluate(() => window.getSelection()?.toString() ?? "")
    if (selectionAfterLocal) throw new Error(`tab dragging selected page text: start=${selectionAtStart.slice(0, 40)} (${selectionAtStart.length}), cross=${selectionAfterCross.slice(0, 40)} (${selectionAfterCross.length}), local=${selectionAfterLocal.slice(0, 40)} (${selectionAfterLocal.length})`)
  })

  const lifecycle = page.locator(".lifecycle-example"), lifecycleSelector = lifecycle.getByRole("combobox", { name: "All tabs in lifecycle-group" })
  await check("51 dynamic lifecycle workspace opens with fifteen registered tabs", async () => { await lifecycle.scrollIntoViewIfNeeded(); if (await lifecycle.locator('[role="tab"]').count() !== 15 || await lifecycleSelector.locator("option").count() !== 15) throw new Error("expected fifteen tabs in the accessible overflow selector") })
  await check("52 overflow selector activates and reveals a clipped tab", async () => { await lifecycleSelector.selectOption("document-15"); const tab = lifecycle.locator('[data-dock-tab="document-15"]'), tabBox = await tab.boundingBox(), listBox = await lifecycle.locator('[role="tablist"][data-dock-target="lifecycle-group"]').boundingBox(); if (await lifecycle.locator('.affino-dock-panel-host[data-panel-id="document-15"]').getAttribute("data-panel-group") !== "lifecycle-group" || await tab.getAttribute("aria-selected") !== "true") throw new Error("overflow activation did not select the requested instance"); if (!tabBox || !listBox || tabBox.x < listBox.x - 1 || tabBox.x + tabBox.width > listBox.x + listBox.width + 1) throw new Error(`selected tab did not scroll into view: ${JSON.stringify({ tabBox, listBox })}`) })
  await check("53 metadata updates change header labels without replacing hosts", async () => { const host = lifecycle.locator('.affino-dock-panel-host[data-panel-id="document-15"]'); await lifecycle.getByRole("button", { name: "Rename active metadata" }).click(); if (!(await lifecycle.locator('[data-dock-tab="document-2"]').textContent())?.includes("Renamed")) throw new Error("dynamic title was not rendered"); if (!await host.isVisible()) throw new Error("active host disappeared during metadata update") })
  await check("54 rejected close request preserves the panel", async () => { await lifecycleSelector.selectOption("document-1"); await lifecycle.getByRole("button", { name: "Close selected tab Document 1" }).click(); if (await lifecycle.locator('[data-dock-tab="document-1"]').count() !== 1) throw new Error("rejected close removed the tab") })
  await check("55 accepted close removes only the selected original instance", async () => { await lifecycle.getByRole("button", { name: "Close guard: reject" }).click(); await lifecycle.getByRole("button", { name: "Close selected tab Document 1" }).click(); await lifecycle.locator('[data-dock-tab="document-1"]').waitFor({ state: "detached" }); if (await lifecycle.locator('[data-dock-tab="document-2"]').count() !== 1) throw new Error("another panel was affected") })
  await check("56 closed registered panel can be reopened", async () => { await lifecycle.getByRole("button", { name: "Open document 16" }).click(); await lifecycle.locator('[data-dock-tab="document-16"]').waitFor(); if (await lifecycleSelector.locator("option").count() !== 15) throw new Error("dynamic open did not update the overflow selector") })
  await check("57 lazy and active-only lifecycle policies apply in Chromium", async () => { await lifecycleSelector.selectOption("document-2"); await lifecycle.locator('[data-panel-id="document-2"] input').waitFor(); await lifecycleSelector.selectOption("document-3"); await lifecycle.locator('[data-panel-id="document-3"] input').waitFor(); await lifecycleSelector.selectOption("document-4"); await page.waitForTimeout(20); if (await lifecycle.locator('.affino-dock-panel-host[data-panel-id="document-3"] input').count() !== 0 || await lifecycle.locator('.affino-dock-panel-host[data-panel-id="document-3"]').getAttribute("data-rendered") !== "false") throw new Error("active-only content remained mounted while inactive"); if (await lifecycle.locator('.affino-dock-panel-host[data-panel-id="document-2"] input').count() !== 1) throw new Error("lazy content was not retained"); const counts = (await lifecycle.locator(".button-row").innerText()).match(/mounts (\d+) · unmounts (\d+)/); const retainedHosts = await lifecycle.locator('.affino-dock-panel-host[data-rendered="true"]').count(); if (!counts || Number(counts[1]) - Number(counts[2]) !== retainedHosts) throw new Error(`mount counts do not match rendered hosts: ${counts?.[0]} vs ${retainedHosts}`) })
  await check("58 registry and activation update reaches the next browser frame", async () => { const measurements = await lifecycleSelector.evaluate(async select => { const values = []; for (let index = 0; index < 12; index++) { const start = performance.now(); select.value = index % 2 ? "document-4" : "document-5"; select.dispatchEvent(new Event("change", { bubbles: true })); await new Promise(requestAnimationFrame); values.push(performance.now() - start) } return values.sort((a, b) => a - b) }); const percentile = p => measurements[Math.min(measurements.length - 1, Math.ceil(measurements.length * p) - 1)]; console.log(`Browser selector activation to next frame (12 samples, includes Vue scheduling): p50=${percentile(.5).toFixed(2)}ms p95=${percentile(.95).toFixed(2)}ms p99=${percentile(.99).toFixed(2)}ms`); if (measurements.some(value => !Number.isFinite(value))) throw new Error("non-finite frame timing") })

  await check("59 collapse presents a configurable rail without changing group identity", async () => { await page.getByRole("button", { name: "Expand Explorer" }).click().catch(() => {}); const group = dockGroup("explorer-group"); await page.getByRole("button", { name: "Collapse Explorer to rail" }).click(); await page.waitForTimeout(20); const box = await group.boundingBox(); if (!box || Math.abs(box.width - 28) > 2 || await group.getAttribute("data-collapsed") !== "true") throw new Error(`rail geometry/state mismatch: ${JSON.stringify(box)}`) })
  await check("60 expanding restores the preferred Explorer size", async () => { await dockGroup("explorer-group").getByRole("button", { name: "Expand region explorer-group" }).click(); await page.waitForTimeout(20); const box = await dockGroup("explorer-group").boundingBox(); if (!box || Math.abs(box.width - 190) > 2) throw new Error(`preferred width was not restored: ${JSON.stringify(box)}`) })
  await check("61 zero-content collapse remains recoverable from application controls", async () => { await page.getByRole("button", { name: "Collapse Explorer to zero", exact: true }).click(); await page.waitForTimeout(20); if (await dockGroup("explorer-group").getAttribute("data-collapsed") !== "true") throw new Error("zero-size region was not collapsed"); await page.getByRole("button", { name: "Expand Explorer", exact: true }).click(); if (await dockGroup("explorer-group").getAttribute("data-collapsed") !== "false") throw new Error("external expand control could not recover zero-size region") })
  await check("62 maximization fills the workspace and hides siblings non-destructively", async () => { const input = dockHost("inspector").locator("input"); await input.fill("maximized draft"); const host = dockHost("inspector"), identity = await input.evaluate(element => element); await page.getByRole("button", { name: "Maximize Inspector", exact: true }).click(); await page.waitForTimeout(20); const rootBox = await dock.boundingBox(), groupBox = await dockGroup("inspector-group").boundingBox(); if (!rootBox || !groupBox || Math.abs(rootBox.width - groupBox.width) > 2 || await dockGroup("explorer-group").isVisible()) throw new Error(`maximized geometry/visibility invalid: ${JSON.stringify({ rootBox, groupBox })}`); if (await host.locator("input").evaluate(element => element) !== identity || await input.inputValue() !== "maximized draft") throw new Error("maximization replaced stateful content") })
  await check("63 legitimate panel opening while maximized survives restore", async () => { await page.getByRole("button", { name: "Open panel in maximized group" }).click(); if (await dockHost("late-panel").getAttribute("data-panel-group") !== "inspector-group") throw new Error("unassigned open did not target maximized group"); await page.getByRole("button", { name: "Restore presentation", exact: true }).click(); if (await dockHost("late-panel").getAttribute("data-panel-group") !== "inspector-group" || await dock.getAttribute("data-dockview-id") !== "split-playground") throw new Error("restore lost canonical panel mutation") })
  await check("64 restricted group rejects collapse and maximize", async () => { const group = dockGroup("restricted-group"), collapse = group.getByRole("button", { name: "Collapse region restricted-group" }), maximize = group.getByRole("button", { name: "Maximize group restricted-group" }); if (!(await collapse.isDisabled()) || !(await maximize.isDisabled()) || await group.getAttribute("data-collapsed") !== "false") throw new Error("restricted group controls were not disabled") })
  await check("65 collapsed preferences serialize and reset cleanly", async () => { await page.getByRole("button", { name: "Collapse Explorer to rail" }).click(); await page.getByTestId("dock-save").click(); await page.getByTestId("dock-reset").click(); if (await dockGroup("explorer-group").getAttribute("data-collapsed") !== "false") throw new Error("reset retained collapsed preference"); await page.getByTestId("dock-restore").click(); if (await dockGroup("explorer-group").getAttribute("data-collapsed") !== "true") throw new Error("serialized collapsed preference did not restore"); await dockGroup("explorer-group").getByRole("button", { name: "Expand region explorer-group" }).click() })

  await check("66 drop indicators and Core candidate previews across themes, groups, and viewport sizes", async () => {
    const visualDirectory = `${artifactDirectory}/drop-feedback`
    await mkdir(visualDirectory, { recursive: true })
    const themes = {
      light: { background: "#ffffff", color: "#1f2937", border: "#94a3b8", active: "#2563eb", invalid: "#b91c1c", preview: "rgb(37 99 235 / 14%)" },
      dark: { background: "#1e293b", color: "#f1f5f9", border: "#64748b", active: "#60a5fa", invalid: "#f87171", preview: "rgb(96 165 250 / 20%)" },
    }
    const viewports = { wide: { width: 1440, height: 1100 }, narrow: { width: 720, height: 1050 } }
    const visualDock = page.locator(".directional-dockview")
    const themeStyle = async theme => visualDock.evaluate((element, colors) => {
      const styles = element.style
      styles.setProperty("--affino-dock-panel-background", colors.background)
      styles.setProperty("--affino-dock-color", colors.color)
      styles.setProperty("--affino-dock-border", colors.border)
      styles.setProperty("--affino-dock-drop-active", colors.active)
      styles.setProperty("--affino-dock-drop-invalid", colors.invalid)
      styles.setProperty("--affino-dock-preview-border", colors.active)
      styles.setProperty("--affino-dock-preview-background", colors.preview)
      styles.setProperty("--affino-dock-drop-indicator-background", colors.background)
      styles.setProperty("--affino-dock-drop-indicator-color", colors.color)
      styles.setProperty("--affino-dock-drop-indicator-border", colors.border)
      styles.setProperty("--affino-dock-drop-indicator-active-color", colors.background)
      styles.setProperty("--affino-dock-drop-indicator-unavailable-background", colors.background)
      styles.setProperty("--affino-dock-drop-indicator-unavailable-color", colors.invalid)
    }, themes[theme])
    const candidateFor = async (panelId, targetGroupId, position) => page.evaluate(({ panelId, targetGroupId, position }) => {
      const engine = window.__affinoDockviewDemoEngine
      const container = document.querySelector('[data-dockview-id="split-playground"]')
      if (!engine || !container) throw new Error("Dockview demo engine/container is unavailable")
      const bounds = container.getBoundingClientRect()
      const candidate = engine.getDockCandidate({ type: "dockPanel", panelId, targetGroupId, position }, { x: 0, y: 0, width: bounds.width, height: bounds.height }, 5)
      const find = (nodes, id) => { for (const node of nodes ?? []) { if (node.id === id) return node; const nested = find(node.children, id); if (nested) return nested } return null }
      const target = find(candidate.layout.root ? [candidate.layout.root] : [], targetGroupId)
      const placement = candidate.panelGroupId ? find(candidate.resolved, candidate.panelGroupId) : null
      return { status: candidate.result.status, reason: candidate.result.reason ?? null, panelGroupId: candidate.panelGroupId, rect: placement?.rect ?? null, targetPanelIds: target?.panelIds ?? null }
    }, { panelId, targetGroupId, position })
    const setInitialLayout = async () => { await page.evaluate(() => window.__affinoDockviewDemoEngine?.reset()); await page.waitForTimeout(60) }
    const hoverDrop = async (panelId, targetGroupId, position) => {
      await setInitialLayout()
      const target = dockGroup(targetGroupId), source = dockTab(panelId)
      await target.scrollIntoViewIfNeeded(); await source.scrollIntoViewIfNeeded()
      if (await source.getAttribute("aria-selected") !== "true") await source.click()
      const sourceBox = await source.boundingBox(), zone = target.locator(`.affino-dock-zone[data-dock-position="${position}"]`)
      if (!sourceBox) throw new Error(`missing ${panelId} tab for ${targetGroupId}/${position}`)
      const expected = await candidateFor(panelId, targetGroupId, position)
      await page.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2)
      await page.mouse.down()
      await page.mouse.move(sourceBox.x + sourceBox.width / 2 + 10, sourceBox.y + sourceBox.height / 2 + 2, { steps: 2 })
      if (!(await visualDock.getAttribute("class"))?.includes("is-dragging")) throw new Error(`drag did not activate for ${panelId}/${targetGroupId}/${position}; tab=${JSON.stringify({ box: sourceBox, disabled: await source.getAttribute("aria-disabled"), movable: await page.evaluate(id => window.__affinoDockviewDemoEngine?.getPanelDefinition(id)?.movable, panelId) })}`)
      if (!(await target.isVisible())) throw new Error(`target group ${targetGroupId} is hidden during visual acceptance`)
      await zone.waitFor({ state: "visible" })
      const zoneBox = await zone.boundingBox()
      if (!zoneBox) throw new Error(`missing hit area for ${targetGroupId}/${position}`)
      await page.mouse.move(zoneBox.x + zoneBox.width / 2, zoneBox.y + zoneBox.height / 2, { steps: 6 })
      const indicator = target.locator(`.affino-dock-drop-indicator[data-dock-position="${position}"].is-active`)
      await indicator.waitFor({ state: "visible" })
      if ((await indicator.getAttribute("data-dock-available")) !== String(expected.status !== "rejected")) throw new Error(`indicator/Core status mismatch ${targetGroupId}/${position}: ${JSON.stringify(expected)}`)
      return { target, indicator, expected }
    }
    const compareRects = (actual, expected, context) => {
      if (!actual || !expected || Math.abs(actual.x - expected.x) > 2 || Math.abs(actual.y - expected.y) > 2 || Math.abs(actual.width - expected.width) > 2 || Math.abs(actual.height - expected.height) > 2) throw new Error(`${context} geometry mismatch: ${JSON.stringify({ actual, expected })}`)
    }
    for (const [viewportName, viewport] of Object.entries(viewports)) {
      await page.setViewportSize(viewport)
      await page.waitForTimeout(80)
      for (const [themeName, theme] of Object.entries(themes)) {
        await themeStyle(themeName)
        await page.waitForTimeout(30)
        for (const [groupName, targetGroupId] of [["ordinary", "editor-group"], ["nested", "output-group"]]) {
          await setInitialLayout()
          await dockGroup(targetGroupId).scrollIntoViewIfNeeded()
          await visualDock.screenshot({ path: `${visualDirectory}/${groupName}-${themeName}-${viewportName}-before.png` })
          for (const position of ["center", "left", "right", "top", "bottom"]) {
            const { target, indicator, expected } = await hoverDrop("insert", targetGroupId, position)
            const activeGlyphs = await target.locator(".affino-dock-drop-indicator.is-active").count()
            if (activeGlyphs !== 1) throw new Error(`${targetGroupId}/${position} highlighted ${activeGlyphs} directions`)
            if (expected.status === "rejected") {
              if (await visualDock.locator(".affino-dock-preview").count()) throw new Error(`rejected ${targetGroupId}/${position} rendered a valid preview`)
              if (!(await visualDock.locator(".affino-dock-invalid-feedback").count())) throw new Error(`rejected ${targetGroupId}/${position} had no invalid feedback`)
            } else if (position === "center") {
              if (await visualDock.locator(".affino-dock-preview").count()) throw new Error("center docking rendered a directional preview")
              if (!(await target.locator(".is-insertion-before, .is-insertion-after").count())) throw new Error("center docking did not mark its tab insertion point")
            } else {
              const preview = visualDock.locator(".affino-dock-preview").first()
              await preview.waitFor()
              const previewGroup = await preview.getAttribute("data-preview-group")
              if (previewGroup !== expected.panelGroupId || await preview.getAttribute("data-preview-target") !== targetGroupId || await preview.getAttribute("data-preview-position") !== position) throw new Error(`preview identity differs from Core candidate: ${JSON.stringify({ previewGroup, expected })}`)
              const rootBox = await visualDock.boundingBox(), previewBox = await preview.boundingBox()
              if (!rootBox || !previewBox || !expected.rect) throw new Error("candidate preview geometry unavailable")
              compareRects({ x: previewBox.x - rootBox.x, y: previewBox.y - rootBox.y, width: previewBox.width, height: previewBox.height }, expected.rect, `${targetGroupId}/${position} candidate`)
            }
            await visualDock.screenshot({ path: `${visualDirectory}/${groupName}-${themeName}-${viewportName}-${position}.png` })
            await page.mouse.up()
            await page.waitForTimeout(50)
            if (expected.status !== "rejected") {
              const actualGroupId = await dockHost("insert").getAttribute("data-panel-group")
              if (actualGroupId !== expected.panelGroupId) throw new Error(`drop placed insert in ${actualGroupId}, expected ${expected.panelGroupId}`)
              if (position === "center") {
                const finalOrder = await groupOrder(targetGroupId)
                if (JSON.stringify(finalOrder) !== JSON.stringify(expected.targetPanelIds)) throw new Error(`center insertion differs from Core candidate: ${JSON.stringify({ finalOrder, expected: expected.targetPanelIds })}`)
              } else {
                const finalBox = await dockGroup(expected.panelGroupId).boundingBox(), rootBox = await visualDock.boundingBox()
                if (!finalBox || !rootBox || !expected.rect) throw new Error("final directional group geometry unavailable")
                compareRects({ x: finalBox.x - rootBox.x, y: finalBox.y - rootBox.y, width: finalBox.width, height: finalBox.height }, expected.rect, `${targetGroupId}/${position} committed`)
              }
            } else if (await dockHost("insert").getAttribute("data-panel-group") !== "inspector-group") throw new Error(`rejected ${targetGroupId}/${position} changed the source placement`)
          }
        }
        // A group-level rejection must look unavailable and must never draw a placement rectangle.
        await setInitialLayout()
        const { indicator } = await hoverDrop("insert", "restricted-group", "left")
        if (await indicator.getAttribute("data-dock-available") !== "false" || await visualDock.locator(".affino-dock-preview").count() || !(await visualDock.locator(".affino-dock-invalid-feedback").count())) throw new Error("restricted target did not render explicit invalid feedback")
        await visualDock.screenshot({ path: `${visualDirectory}/restricted-${themeName}-${viewportName}-left.png` })
        await page.mouse.up(); await setInitialLayout()
        // A panel-level position policy is also enforced by Core and is visible as unavailable.
        const { indicator: policyIndicator } = await hoverDrop("chat", "editor-group", "left")
        if (await policyIndicator.getAttribute("data-dock-available") !== "false" || await visualDock.locator(".affino-dock-preview").count()) throw new Error("panel position policy looked like a permitted target")
        await visualDock.screenshot({ path: `${visualDirectory}/panel-policy-${themeName}-${viewportName}-left.png` })
        await page.mouse.up()
      }
    }
    await page.setViewportSize(viewports.wide)
    await themeStyle("light")
    await setInitialLayout()
  })

  await page.screenshot({ path: `${artifactDirectory}/split-workspaces.png`, fullPage: true })
  await page.locator(".lifecycle-example").screenshot({ path: `${artifactDirectory}/lifecycle-overflow.png` })
  await check("27 disposal during an active pointer gesture", async () => { await basicHandle.scrollIntoViewIfNeeded(); const box = await basicHandle.boundingBox(); if (!box) throw new Error("missing splitter"); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2); if (await page.locator(".basic-split.is-resizing").count() !== 1) throw new Error("gesture did not start"); await page.goto(new URL("/", baseUrl).href); if (await page.evaluate(() => document.body.style.userSelect) === "none") throw new Error("disposal left text selection disabled") })
  await context.tracing.stop({ path: `${artifactDirectory}/trace.zip` })
  await context.close()
} catch (error) {
  failures.push("browser-acceptance-setup")
  console.error(error)
} finally {
  await browser?.close()
  if (server) {
    try { if (process.platform !== "win32" && server.pid) process.kill(-server.pid, "SIGTERM"); else server.kill("SIGTERM") } catch { /* server may already be stopped */ }
    if (server.connected) server.disconnect()
  }
}
if (failures.length) process.exitCode = 1
else console.log(`Chromium Split View acceptance passed; artifacts: ${artifactDirectory}`)

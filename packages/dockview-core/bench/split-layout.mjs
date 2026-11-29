import { createDockviewEngine } from "../dist/index.js"

const SAMPLE_COUNT = Number(process.env.DOCKVIEW_BENCH_SAMPLES ?? 500)
const WARMUP_COUNT = Math.min(50, Math.floor(SAMPLE_COUNT / 5))
const counts = [5, 10, 20, 100, 500]

function makeLayout(count, nested) {
  const panelIds = Array.from({ length: count }, (_, index) => `panel-${index}`)
  let nextId = 0
  const leaf = (panelId) => ({ id: `group-${nextId++}`, type: "tabs", panelIds: [panelId], activePanelId: panelId })
  const groups = panelIds.map(leaf)
  let root
  if (!nested) root = { id: "split-root", type: "split", axis: "x", children: groups, sizes: groups.map((_, index) => ({ mode: index === 0 ? "fixed" : "flex", value: index === 0 ? 260 : index % 3 + 1, min: 24 })) }
  else {
    let level = groups
    while (level.length > 1) {
      const next = []
      for (let index = 0; index < level.length; index += 2) {
        const children = level.slice(index, index + 2)
        if (children.length === 1) next.push(children[0])
        else next.push({ id: `split-${nextId++}`, type: "split", axis: nextId % 2 ? "x" : "y", children, sizes: children.map((_, i) => ({ mode: "flex", value: i + 1, min: 20 })) })
      }
      level = next
    }
    root = level[0]
    if (root.type === "tabs") root = { id: "split-root", type: "split", axis: "x", children: [root, leaf("panel-0")], sizes: [{ mode: "flex", value: 1 }, { mode: "flex", value: 1 }] }
    else root = { ...root, id: "split-root" }
  }
  return { layout: { version: 1, root }, panels: panelIds.map(id => ({ id })) }
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))]
}

function sample(name, operation, count = SAMPLE_COUNT) {
  for (let i = 0; i < WARMUP_COUNT; i++) operation(i)
  const values = []
  for (let i = 0; i < count; i++) {
    const start = performance.now()
    operation(i)
    values.push(performance.now() - start)
  }
  return { operation: name, iterations: count, p50Ms: percentile(values, 0.5), p95Ms: percentile(values, 0.95), p99Ms: percentile(values, 0.99) }
}

const results = []
for (const count of counts) for (const nested of [false, true]) {
  const { layout, panels } = makeLayout(count, nested)
  const engine = createDockviewEngine({ layout, panels })
  const firstSplit = layout.root.type === "split" ? layout.root.id : "split-root"
  const structure = nested ? "nested" : "shallow"
  results.push({ panels: count, structure, ...sample("layout-resolution", () => engine.getResolvedLayout({ x: 0, y: 0, width: 1440, height: 900 })) })
  results.push({ panels: count, structure, ...sample("resize-candidate", index => engine.getResizeCandidate(firstSplit, 0, 260 + index % 3, { x: 0, y: 0, width: 1440, height: 900 })) })
  const dockCommand = { type: "dockPanel", panelId: "panel-0", targetGroupId: "group-1", position: "center" }
  results.push({ panels: count, structure, ...sample("docking-candidate", () => engine.getDockCandidate(dockCommand, { x: 0, y: 0, width: 1440, height: 900 })) })
  if (count <= 20) {
    const collapse = () => {
      if (engine.dispatch({ type: "collapseRegion", nodeId: "group-0", size: 28 }).status !== "committed") throw new Error("collapse benchmark command did not commit")
      if (engine.dispatch({ type: "expandRegion", nodeId: "group-0" }).status !== "committed") throw new Error("expand benchmark command did not commit")
    }
    const maximize = () => {
      if (engine.dispatch({ type: "maximizeGroup", groupId: "group-0" }).status !== "committed") throw new Error("maximize benchmark command did not commit")
      if (engine.dispatch({ type: "restorePresentation" }).status !== "committed") throw new Error("restore benchmark command did not commit")
    }
    results.push({ panels: count, structure, ...sample("collapse-expand-cycle", collapse) })
    results.push({ panels: count, structure, ...sample("maximize-restore-cycle", maximize) })
    engine.dispatch({ type: "collapseRegion", nodeId: "group-0", size: 28 })
    results.push({ panels: count, structure, ...sample("collapsed-layout-resolution", () => engine.getResolvedLayout({ x: 0, y: 0, width: 1440, height: 900 })) })
    engine.dispatch({ type: "expandRegion", nodeId: "group-0" })
  }
  let alternateDockTarget = "group-1"
  results.push({ panels: count, structure, ...sample("docking-commit", () => {
    engine.dispatch({ type: "dockPanel", panelId: "panel-0", targetGroupId: alternateDockTarget, position: "center" })
    alternateDockTarget = alternateDockTarget === "group-1" ? "group-2" : "group-1"
  }) })
  results.push({ panels: count, structure, ...sample("serialization", () => engine.serialize()) })
  const serialized = engine.serialize()
  results.push({ panels: count, structure, ...sample("restore-validation", () => { const target = createDockviewEngine({ panels }); target.restore(serialized); target.dispose() }, Math.max(50, Math.floor(SAMPLE_COUNT / 5))) })
  engine.dispose()
}

process.stdout.write(`${JSON.stringify({ environment: { node: process.version, platform: process.platform, arch: process.arch, warmup: WARMUP_COUNT, sampleCount: SAMPLE_COUNT }, results }, null, 2)}\n`)

import { describe, expect, it, vi } from "vitest"
import { createDockviewEngine, resolveDockLayout, validateLayout } from "../index.js"
import type { DockLayout } from "../types.js"

const initial: DockLayout = { version: 1, root: { id: "root", type: "split", axis: "x", children: [{ id: "left", type: "tabs", panelIds: ["a", "b"], activePanelId: "a" }, { id: "right", type: "tabs", panelIds: ["c"], activePanelId: "c" }], sizes: [{ mode: "fixed", value: 200, min: 120 }, { mode: "flex", value: 1 }] } }
const panels = ["a", "b", "c", "d"].map(id => ({ id }))

describe("Dockview Core", () => {
  it("supports dynamic registration, metadata updates, opening, closing, and safe unregister", () => {
    const engine = createDockviewEngine()
    expect(engine.registerPanel({ id: "doc-1", type: "document", title: "Document" }).status).toBe("committed")
    expect(engine.registerPanel({ id: "doc-1" })).toMatchObject({ status: "rejected", reason: "duplicate-panel-id" })
    expect(engine.registerPanel({ id: "doc-2", type: "document" }).status).toBe("committed")
    expect(engine.dispatch({ type: "openPanel", panelId: "doc-1" }).status).toBe("committed")
    expect(engine.dispatch({ type: "openPanel", panelId: "doc-2", groupId: "group-1" }).status).toBe("committed")
    expect(engine.getPanelLocation("doc-2")).toBe("group-1")
    expect(engine.updatePanelMetadata("doc-1", { title: "Renamed", dirty: true })).toEqual({ status: "committed" })
    expect(engine.getSnapshot().panels.find(panel => panel.id === "doc-1")).toMatchObject({ title: "Renamed", dirty: true })
    expect(engine.unregisterPanel("doc-1")).toMatchObject({ status: "rejected", reason: "panel-open" })
    expect(engine.dispatch({ type: "closePanel", panelId: "doc-2" }).status).toBe("committed")
    expect(engine.dispatch({ type: "closePanel", panelId: "doc-1" }).status).toBe("committed")
    expect(engine.unregisterPanel("doc-1").status).toBe("committed")
    expect(engine.dispatch({ type: "openPanel", panelId: "doc-1" })).toMatchObject({ status: "rejected", reason: "panel-not-registered" })
  })

  it("notifies metadata changes without changing layout and ignores equal metadata", () => {
    const engine = createDockviewEngine({ panels: [{ id: "a", title: "A" }] })
    const listener = vi.fn()
    const subscription = engine.subscribe(listener)
    expect(engine.updatePanelMetadata("a", { title: "A" }).status).toBe("unchanged")
    expect(engine.updatePanelMetadata("a", { title: "A2" }).status).toBe("committed")
    expect(listener).toHaveBeenCalledTimes(2)
    expect(listener.mock.calls[1]?.[0].layout).toBe(listener.mock.calls[0]?.[0].layout)
    subscription.unsubscribe(); engine.dispose()
    expect(engine.registerPanel({ id: "b" })).toMatchObject({ status: "rejected", reason: "disposed" })
  })

  it("treats disabled panels as non-activatable through public commands", () => {
    const engine = createDockviewEngine({ panels: [{ id: "a" }, { id: "b", disabled: true }], layout: { version: 1, root: { id: "group", type: "tabs", panelIds: ["a", "b"], activePanelId: "a" } } })
    expect(engine.dispatch({ type: "activatePanel", panelId: "b" })).toMatchObject({ status: "rejected", reason: "panel-disabled" })
    expect(engine.dispatch({ type: "dockPanel", panelId: "b", targetGroupId: "group", position: "center", insertionIndex: 0 })).toMatchObject({ status: "rejected", reason: "panel-disabled" })
    expect(engine.getSnapshot().layout.root).toMatchObject({ activePanelId: "a", panelIds: ["a", "b"] })
  })

  it("resolves fixed and flexible horizontal sizes with splitter thickness", () => {
    const result = resolveDockLayout(initial.root!, { x: 0, y: 0, width: 800, height: 400 }, 8)
    expect(result[0].children?.map(child => child.rect.width)).toEqual([200, 592])
  })
  it("preserves constraints and stays non-negative when space is insufficient", () => {
    const root = { ...initial.root!, sizes: [{ mode: "fixed" as const, value: 300, min: 200 }, { mode: "fixed" as const, value: 300, min: 200 }] }
    const result = resolveDockLayout(root, { x: 0, y: 0, width: 100, height: 40 })[0]
    expect(result.children?.every(child => child.rect.width >= 0)).toBe(true)
    expect(result.children?.reduce((sum, child) => sum + child.rect.width, 0)).toBeLessThanOrEqual(100)
  })
  it("moves, docks, closes, and normalizes atomically", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    expect(engine.dispatch({ type: "dockPanel", panelId: "b", targetGroupId: "right", position: "center" }).status).toBe("committed")
    expect(engine.getPanelLocation("b")).toBe("right")
    expect(engine.dispatch({ type: "closePanel", panelId: "a" }).status).toBe("committed")
    expect(engine.getSnapshot().layout.root?.id).toBe("right")
    engine.dispose()
  })
  it("rejects invalid batches without publishing partial state", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    const listener = vi.fn(); engine.subscribe(listener); listener.mockClear()
    const before = engine.serialize()
    expect(engine.dispatchBatch([{ type: "activatePanel", panelId: "b" }, { type: "dockPanel", panelId: "missing", targetGroupId: "right", position: "center" }]).status).toBe("rejected")
    expect(engine.serialize()).toBe(before)
    expect(listener).not.toHaveBeenCalled()
  })
  it("round-trips deterministically and recovers groups with unavailable panels", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    expect(engine.restore(engine.serialize()).status).toBe("unchanged")
    const saved = JSON.stringify({ ...initial, root: { ...initial.root, children: [{ ...initial.root!.children[0], panelIds: ["a", "gone"], activePanelId: "gone" }, initial.root!.children[1]] } })
    const recovering = createDockviewEngine({ panels: [{ id: "a" }, { id: "c" }] })
    expect(recovering.restore(saved).status).toBe("committed")
    expect(recovering.getSnapshot().layout.root?.type).toBe("split")
    expect(recovering.getPanelLocation("a")).toBe("left")
    expect(recovering.restore("{").status).toBe("rejected")
  })
  it("validates identity and active tab invariants", () => {
    expect(validateLayout(initial)).toBeNull()
    expect(validateLayout({ version: 1, root: { ...initial.root!, children: [{ id: "x", type: "tabs", panelIds: ["a"], activePanelId: "bad" }, initial.root!.children[1]] } })).toBe("invalid-active-panel")
    expect(validateLayout({ version: 1, root: { id: "group", type: "tabs", panelIds: ["a"], activePanelId: "a", showHeader: "hidden" as never } })).toBe("invalid-group-header")
  })

  it("preserves per-group header presentation through serialization and layout edits", () => {
    const layout: DockLayout = { version: 1, root: { id: "group", type: "tabs", panelIds: ["a", "b"], activePanelId: "a", showHeader: false } }
    const engine = createDockviewEngine({ layout, panels: [{ id: "a" }, { id: "b" }] })
    const serialized = engine.serialize()
    expect(serialized).toContain('"showHeader":false')
    expect(engine.restore(serialized).status).toBe("unchanged")
    expect(engine.dispatch({ type: "activatePanel", panelId: "b" }).status).toBe("committed")
    expect(engine.getSnapshot().layout.root).toMatchObject({ id: "group", showHeader: false, activePanelId: "b" })
    engine.dispose()
  })

  it("resolves vertical and three-child flexible splits", () => {
    const vertical: DockLayout = { version: 1, root: { id: "v", type: "split", axis: "y", children: [{ id: "a", type: "tabs", panelIds: ["a"], activePanelId: "a" }, { id: "b", type: "tabs", panelIds: ["b"], activePanelId: "b" }], sizes: [{ mode: "flex", value: 1 }, { mode: "flex", value: 1 }] } }
    expect(resolveDockLayout(vertical.root!, { x: 0, y: 0, width: 300, height: 204 }, 4)[0]?.children?.map(node => node.rect.height)).toEqual([100, 100])
    const three = { ...initial.root!, children: [...initial.root!.children, { id: "third", type: "tabs" as const, panelIds: ["d"], activePanelId: "d" }], sizes: [{ mode: "flex" as const, value: 1 }, { mode: "flex" as const, value: 1 }, { mode: "flex" as const, value: 1 }] }
    expect(resolveDockLayout(three, { x: 0, y: 0, width: 612, height: 80 }, 6)[0]?.children?.map(node => node.rect.width)).toEqual([200, 200, 200])
  })

  it("redistributes flexible space around minimum and maximum constraints", () => {
    const split = { ...initial.root!, children: [...initial.root!.children, { id: "third", type: "tabs" as const, panelIds: ["d"], activePanelId: "d" }], sizes: [{ mode: "flex" as const, value: 1, max: 100 }, { mode: "flex" as const, value: 1 }, { mode: "flex" as const, value: 1 }] }
    const maxed = resolveDockLayout(split, { x: 0, y: 0, width: 604, height: 60 }, 2)[0]!
    expect(maxed.children?.map(node => node.rect.width)).toEqual([100, 250, 250])
    const minSplit = { ...split, sizes: [{ mode: "flex" as const, value: 1, min: 300 }, { mode: "flex" as const, value: 1 }, { mode: "flex" as const, value: 1 }] }
    expect(resolveDockLayout(minSplit, { x: 0, y: 0, width: 606, height: 60 }, 3)[0]?.children?.map(node => node.rect.width)).toEqual([300, 150, 150])
  })

  it("reports unused space when all eligible children reach their maximum", () => {
    const split = { ...initial.root!, sizes: [{ mode: "flex" as const, value: 1, max: 120 }, { mode: "flex" as const, value: 1, max: 120 }] }
    const resolved = resolveDockLayout(split, { x: 0, y: 0, width: 500, height: 50 }, 4)[0]!
    expect(resolved.children?.map(node => node.rect.width)).toEqual([120, 120])
    expect(resolved.constraints).toMatchObject({ feasible: true, unused: 256, compressed: 0 })
  })

  it("marks incompatible group panel constraints as a configuration conflict", () => {
    const group: DockLayout = { version: 1, root: { id: "tabs", type: "tabs", panelIds: ["a", "b"], activePanelId: "a" } }
    const resolved = resolveDockLayout(group.root!, { x: 0, y: 0, width: 600, height: 200 }, 4, [{ id: "a", minWidth: 200, maxWidth: 300 }, { id: "b", minWidth: 100, maxWidth: 150 }])[0]!
    expect(resolved.constraints).toMatchObject({ feasible: false, conflict: true, minimum: 200, maximum: 150, compressed: 50 })
  })

  it("propagates nested same-axis and cross-axis constraints and stable group constraints", () => {
    const nested: DockLayout = { version: 1, root: { id: "outer", type: "split", axis: "x", children: [{ id: "inner", type: "split", axis: "x", children: [{ id: "a", type: "tabs", panelIds: ["a", "b"], activePanelId: "a" }, { id: "c", type: "tabs", panelIds: ["c"], activePanelId: "c" }], sizes: [{ mode: "flex", value: 1 }, { mode: "flex", value: 1 }] }, { id: "d", type: "tabs", panelIds: ["d"], activePanelId: "d" }], sizes: [{ mode: "flex", value: 1 }, { mode: "flex", value: 1 }] } }
    const definitions = [{ id: "a", minWidth: 110, maxWidth: 500, minHeight: 90 }, { id: "b", minWidth: 180, maxWidth: 420, minHeight: 120 }, { id: "c", minWidth: 70, maxWidth: 500, minHeight: 200 }, { id: "d", minWidth: 90, maxWidth: 500, minHeight: 150 }]
    const resolved = resolveDockLayout(nested.root!, { x: 0, y: 0, width: 600, height: 300 }, 4, definitions)[0]!
    expect(resolved.constraints?.minimum).toBe(348)
    expect(resolved.crossConstraints?.minimum).toBe(200)
    expect(resolved.children?.[0]?.crossConstraints?.minimum).toBe(200)
    expect(resolved.children?.[0]?.constraints?.minimum).toBe(254)
    expect(resolved.children?.[0]?.children?.[0]?.constraints?.minimum).toBe(180)
    const tabbed = resolved.children?.[0]?.children?.[0]
    expect(tabbed?.constraints?.minimum).toBe(180)
  })

  it("collapses and expands without changing canonical sizing or identities", () => {
    const engine = createDockviewEngine({ layout: initial, panels: [{ id: "a" }, { id: "b" }, { id: "c" }] })
    const before = engine.getSnapshot().layout
    expect(engine.dispatch({ type: "collapseRegion", nodeId: "left", size: 24 })).toEqual({ status: "committed" })
    expect(engine.getSnapshot().layout).toBe(before)
    expect(engine.getSnapshot().collapsedRegions).toEqual([{ nodeId: "left", size: 24 }])
    const compressed = engine.getResolvedLayout({ x: 0, y: 0, width: 800, height: 300 })[0]!
    expect(compressed.children?.[0]).toMatchObject({ id: "left", collapsed: true, rect: { width: 24 } })
    expect(engine.dispatch({ type: "collapseRegion", nodeId: "right" })).toMatchObject({ status: "rejected", reason: "last-visible-region" })
    expect(engine.dispatch({ type: "expandRegion", nodeId: "left" }).status).toBe("committed")
    expect(engine.getResolvedLayout({ x: 0, y: 0, width: 800, height: 300 })[0]?.children?.[0]?.rect.width).toBe(200)
    expect(engine.serialize()).toContain('"version":2')
  })

  it("maximizes a stable group non-destructively and restores current canonical changes", () => {
    const engine = createDockviewEngine({ layout: initial, panels: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }] })
    const canonical = engine.getSnapshot().layout
    expect(engine.dispatch({ type: "maximizeGroup", groupId: "right" }).status).toBe("committed")
    expect(engine.getSnapshot().layout).toBe(canonical)
    let resolved = engine.getResolvedLayout({ x: 0, y: 0, width: 800, height: 400 })[0]!
    expect(resolved.children?.[0]?.visible).toBe(false)
    expect(resolved.children?.[1]).toMatchObject({ id: "right", maximized: true, rect: { width: 800 } })
    expect(engine.dispatch({ type: "activatePanel", panelId: "c" }).status).toBe("unchanged")
    expect(engine.getSnapshot().maximizedGroupId).toBe("right")
    expect(engine.dispatch({ type: "restorePresentation" }).status).toBe("committed")
    expect(engine.getSnapshot().layout).toBe(canonical)
    expect(engine.getResolvedLayout({ x: 0, y: 0, width: 800, height: 400 })[0]?.children?.[0]?.visible).not.toBe(false)
  })

  it("persists collapse preferences but treats maximization as transient", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    engine.dispatch({ type: "collapseRegion", nodeId: "left", size: 0 })
    engine.dispatch({ type: "maximizeGroup", groupId: "right" })
    const serialized = engine.serialize()
    const restored = createDockviewEngine({ panels })
    expect(restored.restore(serialized).status).toBe("committed")
    expect(restored.getSnapshot()).toMatchObject({ maximizedGroupId: null, collapsedRegions: [{ nodeId: "left", size: 0 }] })
    expect(restored.restore(JSON.stringify(initial)).status).toBe("committed")
    expect(restored.getSnapshot().collapsedRegions).toEqual([])
  })

  it("drops obsolete collapse IDs and restores one region when all saved groups were collapsed", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    const saved = { version: 2 as const, layout: initial, collapsedRegions: [{ nodeId: "removed-group", size: 24 }, { nodeId: "left", size: 0 }, { nodeId: "right", size: 28 }] }
    expect(engine.restore(saved).status).toBe("committed")
    expect(engine.getSnapshot().collapsedRegions).toEqual([{ nodeId: "left", size: 0 }])
    expect(Object.isFrozen(engine.getSnapshot().presentation)).toBe(true)
    expect(Object.isFrozen(engine.getSnapshot().presentation.collapsedRegions[0])).toBe(true)
  })

  it("enforces presentation visibility rules for docking and resizing", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    engine.dispatch({ type: "collapseRegion", nodeId: "left", size: 20 })
    const before = engine.serialize()
    expect(engine.dispatch({ type: "dockPanel", panelId: "c", targetGroupId: "left", position: "center" })).toMatchObject({ status: "rejected", reason: "target-collapsed" })
    expect(engine.serialize()).toBe(before)
    engine.dispatch({ type: "expandRegion", nodeId: "left" })
    engine.dispatch({ type: "maximizeGroup", groupId: "right" })
    expect(engine.dispatch({ type: "dockPanel", panelId: "a", targetGroupId: "right", position: "left" })).toMatchObject({ status: "rejected", reason: "target-not-visible" })
    expect(engine.getResizeCandidate("root", 0, 240, { x: 0, y: 0, width: 800, height: 300 }).command).toMatchObject({ status: "rejected", reason: "presentation-restricted" })
    expect(engine.dispatch({ type: "dockPanel", panelId: "a", targetGroupId: "right", position: "center" }).status).toBe("committed")
    expect(engine.getSnapshot().maximizedGroupId).toBe("right")
  })

  it("clears presentation identities when their canonical groups are removed", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    engine.dispatch({ type: "collapseRegion", nodeId: "left" })
    engine.dispatch({ type: "closePanel", panelId: "a" }); engine.dispatch({ type: "closePanel", panelId: "b" })
    expect(engine.getSnapshot().collapsedRegions).toEqual([])
    engine.dispatch({ type: "maximizeGroup", groupId: "right" })
    engine.dispatch({ type: "closePanel", panelId: "c" })
    expect(engine.getSnapshot().maximizedGroupId).toBeNull()
  })

  it("compresses only resolved geometry and restores preferred sizes when space returns", () => {
    const engine = createDockviewEngine({ layout: initial, panels: [{ id: "a", minWidth: 120 }, { id: "b" }, { id: "c" }, { id: "d" }] })
    const saved = engine.serialize()
    const small = engine.getResolvedLayout({ x: 0, y: 0, width: 100, height: 50 })[0]!
    expect(small.constraints?.feasible).toBe(false)
    expect(small.constraints?.compressed).toBeGreaterThan(0)
    expect(small.children?.every(child => Number.isFinite(child.rect.width) && child.rect.width >= 0)).toBe(true)
    expect(engine.getResolvedLayout({ x: 0, y: 0, width: 800, height: 50 })[0]?.children?.[0]?.rect.width).toBe(200)
    expect(engine.serialize()).toBe(saved)
  })

  it("previews a resize without publishing and commits once while preserving flexible siblings", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    const listener = vi.fn(); engine.subscribe(listener); listener.mockClear()
    const candidate = engine.getResizeCandidate("root", 0, 260, { x: 0, y: 0, width: 800, height: 400 })
    expect(candidate.command.status).toBe("committed")
    expect(candidate.resolved[0]?.children?.map(node => node.rect.width)).toEqual([260, 536])
    expect(engine.getSnapshot().layout.root?.type === "split" && engine.getSnapshot().layout.root.sizes[0]?.mode).toBe("fixed")
    expect(listener).not.toHaveBeenCalled()
    expect(engine.commitResizeCandidate(candidate).status).toBe("committed")
    expect(listener).toHaveBeenCalledTimes(1)
    const root = engine.getSnapshot().layout.root
    expect(root?.type === "split" && root.sizes[1]?.mode).toBe("flex")
  })

  it("cascades resize through later siblings while respecting every bound", () => {
    const layout: DockLayout = { version: 1, root: { id: "root", type: "split", axis: "x", children: ["explorer", "editor", "tools"].map(id => ({ id, type: "tabs" as const, panelIds: [id], activePanelId: id })), sizes: [{ mode: "fixed", value: 280, min: 200 }, { mode: "flex", value: 1, min: 200 }, { mode: "fixed", value: 300, min: 200 }] } }
    const engine = createDockviewEngine({ layout, panels: ["explorer", "editor", "tools"].map(id => ({ id })) })
    const container = { x: 0, y: 0, width: 1280, height: 800 }
    const candidate = engine.getResizeCandidate("root", 0, 900, container, 5, { mode: "cascade" })
    expect(candidate.command.status).toBe("committed")
    expect(candidate.resolved[0]?.children?.map(node => node.rect.width)).toEqual([870, 200, 200])
    expect(engine.getSnapshot().layout.root?.type === "split" && engine.getSnapshot().layout.root.sizes.map(size => size.value)).toEqual([280, 1, 300])
    expect(engine.commitResizeCandidate(candidate).status).toBe("committed")
    expect(engine.getResolvedLayout(container, 5)[0]?.children?.map(node => node.rect.width)).toEqual([870, 200, 200])
  })

  it("continues cascade through siblings before the resized boundary", () => {
    const layout: DockLayout = { version: 1, root: { id: "root", type: "split", axis: "x", children: ["explorer", "editor", "tools"].map(id => ({ id, type: "tabs" as const, panelIds: [id], activePanelId: id })), sizes: [{ mode: "fixed", value: 280, min: 200 }, { mode: "flex", value: 1, min: 200 }, { mode: "fixed", value: 300, min: 200 }] } }
    const engine = createDockviewEngine({ layout, panels: ["explorer", "editor", "tools"].map(id => ({ id })) })
    const container = { x: 0, y: 0, width: 1280, height: 800 }
    const before = engine.getSnapshot()
    const candidate = engine.getResizeCandidate("root", 1, 120, container, 5, { mode: "cascade" })
    expect(candidate.command.status).toBe("committed")
    expect(candidate.resolved[0]?.children?.map(node => node.rect.width)).toEqual([200, 200, 870])
    expect(engine.getSnapshot()).toBe(before)
    expect(engine.commitResizeCandidate(candidate).status).toBe("committed")
    expect(engine.getResolvedLayout(container, 5)[0]?.children?.map(node => node.rect.width)).toEqual([200, 200, 870])
    engine.reset()
    const overshot = engine.getResizeCandidate("root", 1, -50, container, 5, { mode: "cascade" })
    expect(overshot.command.status).toBe("committed")
    expect(overshot.resolved[0]?.children?.map(node => node.rect.width)).toEqual([200, 200, 870])
  })

  it("continues positive boundary movement into earlier siblings after the adjacent maximum", () => {
    const layout: DockLayout = { version: 1, root: { id: "root", type: "split", axis: "x", children: ["explorer", "editor", "tools"].map(id => ({ id, type: "tabs" as const, panelIds: [id], activePanelId: id })), sizes: [{ mode: "fixed", value: 280, min: 200, max: 350 }, { mode: "fixed", value: 290, min: 200, max: 300 }, { mode: "flex", value: 1, min: 200 }] } }
    const engine = createDockviewEngine({ layout, panels: ["explorer", "editor", "tools"].map(id => ({ id })) })
    const candidate = engine.getResizeCandidate("root", 1, 500, { x: 0, y: 0, width: 1280, height: 800 }, 5, { mode: "cascade" })
    expect(candidate.command.status).toBe("committed")
    expect(candidate.resolved[0]?.children?.map(node => node.rect.width)).toEqual([350, 300, 620])
  })

  it("preserves fixed and flexible preferences through responsive sizing and serialization", () => {
    const layout: DockLayout = { version: 1, root: { id: "root", type: "split", axis: "x", children: ["explorer", "workspace", "inspector"].map(id => ({ id, type: "tabs" as const, panelIds: [id], activePanelId: id })), sizes: [{ mode: "fixed", value: 280, min: 200 }, { mode: "flex", value: 1, min: 200 }, { mode: "fixed", value: 300, min: 200 }] } }
    const engine = createDockviewEngine({ layout, panels: ["explorer", "workspace", "inspector"].map(id => ({ id })) })
    const container = { x: 0, y: 0, width: 1280, height: 800 }
    const candidate = engine.getResizeCandidate("root", 0, 900, container, 5, { mode: "cascade" })
    expect(candidate.command.status).toBe("committed")
    expect(candidate.layout.root?.type === "split" && candidate.layout.root.sizes.map(size => size.mode)).toEqual(["fixed", "flex", "fixed"])
    expect(candidate.resolved[0]?.children?.map(node => node.rect.width)).toEqual([870, 200, 200])
    engine.commitResizeCandidate(candidate)
    const serialized = engine.serialize()
    const expected = (width: number) => engine.getResolvedLayout({ ...container, width }, 5)[0]?.children?.map(node => node.rect.width)
    expect(expected(1500)).toEqual([870, 420, 200])
    expect(expected(610)).toEqual([200, 200, 200])
    const compressed = expected(500)!
    expect(compressed.every(Number.isFinite)).toBe(true)
    expect(compressed.reduce((sum, value) => sum + value, 0) + 10).toBeCloseTo(500, 7)
    expect(expected(1500)).toEqual([870, 420, 200])
    const restored = createDockviewEngine({ layout, panels: ["explorer", "workspace", "inspector"].map(id => ({ id })) })
    expect(restored.restore(serialized).status).toBe("committed")
    expect(restored.getSnapshot().layout.root?.type === "split" && restored.getSnapshot().layout.root.sizes.map(size => size.mode)).toEqual(["fixed", "flex", "fixed"])
    expect(restored.getResolvedLayout(container, 5)[0]?.children?.map(node => node.rect.width)).toEqual([870, 200, 200])
  })

  it.each([3, 4, 5])("cascades both resize directions across %i horizontal and vertical siblings", count => {
    for (const axis of ["x", "y"] as const) {
      const children = Array.from({ length: count }, (_, index) => ({ id: `pane-${index}`, type: "tabs" as const, panelIds: [`pane-${index}`], activePanelId: `pane-${index}` }))
      const layout: DockLayout = { version: 1, root: { id: "root", type: "split", axis, children, sizes: children.map(() => ({ mode: "flex", value: 1, min: 80, max: 500 })) } }
      const panels = children.map(child => ({ id: child.id }))
      const engine = createDockviewEngine({ layout, panels })
      const container = axis === "x" ? { x: 0, y: 0, width: 1000, height: 800 } : { x: 0, y: 0, width: 800, height: 1000 }
      for (const requested of [500, 100]) {
        const candidate = engine.getResizeCandidate("root", 0, requested, container, 5, { mode: "cascade" })
        expect(candidate.command.status).toBe("committed")
        const sizes = candidate.resolved[0]?.children?.map(node => axis === "x" ? node.rect.width : node.rect.height) ?? []
        expect(sizes[0]).toBeGreaterThanOrEqual(80)
        expect(sizes[0]).toBeLessThanOrEqual(500)
        expect(sizes.every(size => size >= 80 && size <= 500)).toBe(true)
        expect(sizes.reduce((sum, size) => sum + size, 0) + 5 * (count - 1)).toBeCloseTo(axis === "x" ? container.width : container.height, 7)
        expect(engine.commitResizeCandidate(candidate).status).toBe("committed")
        expect(engine.getResolvedLayout(container, 5)[0]?.children?.map(node => axis === "x" ? node.rect.width : node.rect.height)).toEqual(sizes)
      }
    }
  })

  it("continues past non-resizable intermediate siblings, honors maxima, and stops at exhausted capacity", () => {
    const layout: DockLayout = { version: 1, root: { id: "root", type: "split", axis: "x", children: [0, 1, 2, 3].map(index => ({ id: `p${index}`, type: "tabs" as const, panelIds: [`p${index}`], activePanelId: `p${index}` })), sizes: [{ mode: "fixed", value: 200, min: 100, max: 400 }, { mode: "fixed", value: 100, min: 100, max: 400 }, { mode: "fixed", value: 300, min: 100, max: 400, resizable: false }, { mode: "fixed", value: 380, min: 100, max: 400 }] } }
    const engine = createDockviewEngine({ layout, panels: [0, 1, 2, 3].map(index => ({ id: `p${index}` })) })
    const rect = { x: 0, y: 0, width: 995, height: 500 }
    const candidate = engine.getResizeCandidate("root", 0, 600, rect, 5, { mode: "cascade" })
    expect(candidate.resolved[0]?.children?.map(node => node.rect.width)).toEqual([400, 100, 300, 180])
    expect(candidate.layout.root?.type === "split" && candidate.layout.root.sizes[2]?.resizable).toBe(false)
    expect(engine.commitResizeCandidate(candidate).status).toBe("committed")
    const exhausted = engine.getResizeCandidate("root", 0, 900, rect, 5, { mode: "cascade" })
    expect(exhausted.resolved[0]?.children?.map(node => node.rect.width)).toEqual([400, 100, 300, 180])
    expect(exhausted.command.status).toBe("unchanged")
  })

  it("keeps fractional cascade candidates stable and rejects collapsed split resizing", () => {
    const layout: DockLayout = { version: 1, root: { id: "root", type: "split", axis: "x", children: ["a", "b", "c"].map(id => ({ id, type: "tabs" as const, panelIds: [id], activePanelId: id })), sizes: [{ mode: "fixed", value: 230.25, min: 100 }, { mode: "flex", value: 2, min: 100 }, { mode: "fixed", value: 210.5, min: 100 }] } }
    const engine = createDockviewEngine({ layout, panels: ["a", "b", "c"].map(id => ({ id })) })
    const rect = { x: 0, y: 0, width: 900.5, height: 300 }
    const candidate = engine.getResizeCandidate("root", 0, 500.75, rect, 5, { mode: "cascade" })
    expect(candidate.command.status).toBe("committed")
    expect(engine.commitResizeCandidate(candidate).status).toBe("committed")
    const widths = engine.getResolvedLayout(rect, 5)[0]?.children?.map(node => node.rect.width)
    expect(widths).toEqual(candidate.resolved[0]?.children?.map(node => node.rect.width))
    const second = engine.getResizeCandidate("root", 0, 400.125, rect, 5, { mode: "cascade" })
    expect(second.command.status).toBe("committed")
    expect(engine.commitResizeCandidate(second).status).toBe("committed")
    for (let index = 0; index < 20; index++) {
      const requested = index % 2 ? 400.125 : 500.75
      const repeated = engine.getResizeCandidate("root", 0, requested, rect, 5, { mode: "cascade" })
      expect(repeated.command.status).toBe("committed")
      expect(engine.commitResizeCandidate(repeated).status).toBe("committed")
      const current = engine.getResolvedLayout(rect, 5)[0]?.children?.map(node => node.rect.width) ?? []
      expect(current.reduce((sum, width) => sum + width, 0) + 10).toBeCloseTo(rect.width, 7)
    }
    engine.dispatch({ type: "collapseRegion", nodeId: "c", size: 20 })
    expect(engine.getResizeCandidate("root", 0, 450, rect, 5, { mode: "cascade" }).command).toMatchObject({ status: "rejected", reason: "presentation-restricted" })
  })

  it("keeps nested cascade ownership local and preserves adjacent non-resizable rejection", () => {
    const child = (id: string) => ({ id, type: "tabs" as const, panelIds: [id], activePanelId: id })
    const layout: DockLayout = { version: 1, root: { id: "outer", type: "split", axis: "x", children: [{ id: "inner", type: "split", axis: "y", children: [child("a"), child("b"), child("c")], sizes: [{ mode: "fixed", value: 300, min: 100 }, { mode: "flex", value: 1, min: 100 }, { mode: "fixed", value: 200, min: 100 }] }, child("d")], sizes: [{ mode: "flex", value: 1 }, { mode: "fixed", value: 200 }] } }
    const engine = createDockviewEngine({ layout, panels: ["a", "b", "c", "d"].map(id => ({ id })) })
    const candidate = engine.getResizeCandidate("inner", 0, 900, { x: 0, y: 0, width: 800, height: 1000 }, 5, { mode: "cascade" })
    expect(candidate.command.status).toBe("committed")
    const inner = candidate.resolved[0]?.children?.[0]?.children
    expect(inner?.map(node => node.rect.height)).toEqual([790, 100, 100])
    expect(candidate.resolved[0]?.children?.[1]?.rect.height).toBe(1000)

    const lockedLayout: DockLayout = { version: 1, root: { id: "locked", type: "split", axis: "x", children: [child("left"), child("right")], sizes: [{ mode: "fixed", value: 200 }, { mode: "flex", value: 1, resizable: false }] } }
    const locked = createDockviewEngine({ layout: lockedLayout, panels: [{ id: "left" }, { id: "right" }] })
    expect(locked.getResizeCandidate("locked", 0, 300, { x: 0, y: 0, width: 800, height: 400 }, 5, { mode: "cascade" }).command).toMatchObject({ status: "rejected", reason: "resize-disabled" })
  })

  it("rejects invalid resize targets and non-finite values, and recognizes valid no-ops", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    expect(engine.dispatch({ type: "resizeChild", splitId: "missing", childIndex: 0, size: 10 }).status).toBe("rejected")
    expect(engine.dispatch({ type: "resizeChild", splitId: "root", childIndex: 0, size: Infinity }).status).toBe("rejected")
    expect(engine.dispatch({ type: "resizeChild", splitId: "root", childIndex: 0, size: 100 }).status).toBe("rejected")
    expect(engine.dispatch({ type: "resizeChild", splitId: "root", childIndex: 0, size: 200 }).status).toBe("unchanged")
  })

  it("equalizes and restores one split without disturbing the rest of the layout", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    expect(engine.dispatch({ type: "equalizeSplit", splitId: "root" }).status).toBe("committed")
    const equalized = engine.getSnapshot().layout.root
    expect(equalized?.type === "split" && equalized.sizes.every(size => size.mode === "flex" && size.value === 1)).toBe(true)
    expect(engine.dispatch({ type: "resetSplit", splitId: "root" }).status).toBe("committed")
    const reset = engine.getSnapshot().layout.root
    expect(reset?.type === "split" ? reset.sizes : []).toEqual(initial.root?.type === "split" ? initial.root.sizes : [])
  })

  it("keeps preferred split sizes stable through repeated container changes and resize reversals", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    const original = engine.serialize()
    for (let iteration = 0; iteration < 20; iteration++) {
      const candidate = engine.getResizeCandidate("root", 0, 220 + (iteration % 2) * 30, { x: 0, y: 0, width: 800, height: 300 })
      expect(engine.commitResizeCandidate(candidate).status).toBe("committed")
    }
    expect(engine.getResolvedLayout({ x: 0, y: 0, width: 180, height: 300 })[0]?.children?.every(child => Number.isFinite(child.rect.width) && child.rect.width >= 0)).toBe(true)
    expect(engine.getResolvedLayout({ x: 0, y: 0, width: 1000, height: 300 })[0]?.children?.[0]?.rect.width).toBe(250)
    expect(engine.serialize()).not.toBe(original)
  })

  it("keeps candidate revision ownership and subscription lifecycles independent", () => {
    const first = createDockviewEngine({ layout: initial, panels }), second = createDockviewEngine({ layout: initial, panels })
    const notifications = vi.fn(), unsubscribe = first.subscribe(notifications)
    expect(notifications).toHaveBeenCalledTimes(1)
    const candidate = first.getResizeCandidate("root", 0, 240, { x: 0, y: 0, width: 800, height: 400 })
    second.dispatch({ type: "activatePanel", panelId: "b" })
    const firstRoot = first.getSnapshot().layout.root
    expect(firstRoot?.type === "split" && firstRoot.children[0]?.type === "tabs" ? firstRoot.children[0].activePanelId : null).toBe("a")
    expect(first.commitResizeCandidate(candidate).status).toBe("committed")
    unsubscribe.unsubscribe(); first.dispose()
    expect(first.dispatch({ type: "activatePanel", panelId: "b" }).status).toBe("rejected")
    second.dispose()
  })

  it("rejects a resize candidate after a newer committed layout mutation", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    const candidate = engine.getResizeCandidate("root", 0, 240, { x: 0, y: 0, width: 800, height: 300 })
    engine.dispatch({ type: "activatePanel", panelId: "b" })
    expect(engine.commitResizeCandidate(candidate)).toMatchObject({ status: "rejected", reason: "stale-candidate" })
    expect(engine.getSnapshot().layout.root?.type === "split" && engine.getSnapshot().layout.root.sizes[0]?.value).toBe(200)
  })

  it("resolves a zero-sized container without non-finite geometry", () => {
    const result = resolveDockLayout(initial.root!, { x: 10, y: 20, width: 0, height: 0 })[0]!
    expect(result.children?.every(child => child.rect.width === 0 && child.rect.height === 0)).toBe(true)
    expect(result.children?.every(child => Number.isFinite(child.rect.x) && Number.isFinite(child.rect.y))).toBe(true)
  })

  it("keeps generated split geometry finite, bounded, and overlap-free", () => {
    let seed = 73291
    const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 }
    for (let sample = 0; sample < 60; sample++) {
      const count = 2 + Math.floor(random() * 5)
      const ids = Array.from({ length: count }, (_, index) => `p${index}`)
      const root = { id: `s${sample}`, type: "split" as const, axis: (random() > 0.5 ? "x" : "y") as "x" | "y", children: ids.map((id, index) => ({ id: `g${index}`, type: "tabs" as const, panelIds: [id], activePanelId: id })), sizes: ids.map(() => ({ mode: "flex" as const, value: 0.2 + random() * 4, min: random() * 20, max: 100 + random() * 800 })) }
      const layout = resolveDockLayout(root, { x: 0, y: 0, width: random() * 1200, height: random() * 900 }, random() * 8)[0]!
      const axis: "width" | "height" = root.axis === "x" ? "width" : "height", pos: "x" | "y" = root.axis === "x" ? "x" : "y"
      for (const child of layout.children ?? []) {
        expect(Number.isFinite(child.rect[axis])).toBe(true)
        expect(child.rect[axis]).toBeGreaterThanOrEqual(0)
        expect(Number.isFinite(child.rect[pos])).toBe(true)
      }
      for (let i = 1; i < (layout.children?.length ?? 0); i++) expect(layout.children![i]!.rect[pos]).toBeGreaterThanOrEqual(layout.children![i - 1]!.rect[pos] + layout.children![i - 1]!.rect[axis])
    }
  })

  it("docks into center with a stable insertion index and preserves the active tab", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    expect(engine.dispatch({ type: "dockPanel", panelId: "b", targetGroupId: "right", position: "center", insertionIndex: 0 }).status).toBe("committed")
    const group = engine.getSnapshot().layout.root?.type === "split" ? engine.getSnapshot().layout.root.children[1] : null
    expect(group).toMatchObject({ id: "right", type: "tabs", panelIds: ["b", "c"], activePanelId: "b" })
    engine.dispose()
  })

  it.each([["left", "x", 0], ["right", "x", 1], ["top", "y", 0], ["bottom", "y", 1]] as const)("docks %s beside a target and normalizes the empty source", (position, axis, targetIndex) => {
    const engine = createDockviewEngine({ layout: initial, panels })
    expect(engine.dispatch({ type: "dockPanel", panelId: "c", targetGroupId: "left", position }).status).toBe("committed")
    const root = engine.getSnapshot().layout.root
    expect(root?.type).toBe("split")
    if (root?.type === "split") {
      expect(root.axis).toBe(axis)
      const placedIndex = root.children.findIndex(node => node.type === "tabs" && node.panelIds.includes("c"))
      expect(placedIndex).toBe(targetIndex)
      expect(root.children).toHaveLength(2)
    }
    expect(engine.getPanelLocation("c")).not.toBeNull()
    expect(engine.serialize()).not.toContain('"id":"right"')
    engine.dispose()
  })

  it("reuses a compatible parent split and preserves unaffected node identities and sizes", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    const before = engine.getSnapshot().layout.root
    expect(engine.dispatch({ type: "dockPanel", panelId: "d", targetGroupId: "right", position: "left" }).status).toBe("committed")
    const root = engine.getSnapshot().layout.root
    expect(root?.type).toBe("split")
    if (root?.type === "split" && before?.type === "split") {
      expect(root.id).toBe("root")
      expect(root.children.map(node => node.id)).toEqual(["left", "d-group", "right"])
      expect(root.sizes[0]).toEqual(before.sizes[0])
    }
    engine.dispose()
  })

  it("supports same-group reorder and makes singleton directional docking a no-op", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    expect(engine.dispatch({ type: "dockPanel", panelId: "b", targetGroupId: "left", position: "center", insertionIndex: 0 }).status).toBe("committed")
    expect(engine.getSnapshot().layout.root?.type === "split" && engine.getSnapshot().layout.root.children[0]?.type === "tabs" ? engine.getSnapshot().layout.root.children[0].panelIds : []).toEqual(["b", "a"])
    expect(engine.dispatch({ type: "dockPanel", panelId: "c", targetGroupId: "right", position: "right" }).status).toBe("unchanged")
    expect(validateLayout(engine.getSnapshot().layout)).toBeNull()
    engine.dispose()
  })

  it("splits a multi-panel source group against itself and deterministically activates the remainder", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    expect(engine.dispatch({ type: "dockPanel", panelId: "a", targetGroupId: "left", position: "bottom" }).status).toBe("committed")
    expect(engine.getPanelLocation("a")).toBe("a-group")
    const outer = engine.getSnapshot().layout.root
    const group = outer?.type === "split" && outer.children[0]?.type === "split" ? outer.children[0].children.find(node => node.type === "tabs" && node.id === "left") : null
    expect(group).toMatchObject({ id: "left", type: "tabs", panelIds: ["b"], activePanelId: "b" })
    engine.dispose()
  })

  it("keeps the correct preferred size paired with each sibling when a middle group is removed", () => {
    const layout: DockLayout = { version: 1, root: { id: "three", type: "split", axis: "x", children: ["a", "b", "c"].map(id => ({ id, type: "tabs" as const, panelIds: [id], activePanelId: id })), sizes: [{ mode: "fixed", value: 160 }, { mode: "flex", value: 2, min: 100 }, { mode: "fixed", value: 280 }] } }
    const engine = createDockviewEngine({ layout, panels })
    expect(engine.dispatch({ type: "closePanel", panelId: "b" }).status).toBe("committed")
    const root = engine.getSnapshot().layout.root
    expect(root?.type === "split" ? root.sizes : []).toEqual([{ mode: "fixed", value: 160 }, { mode: "fixed", value: 280 }])
    engine.dispose()
  })

  it("previews directional docking without publishing and commits the exact candidate", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    const listener = vi.fn(); engine.subscribe(listener); listener.mockClear()
    const candidate = engine.getDockCandidate({ type: "dockPanel", panelId: "b", targetGroupId: "right", position: "bottom" }, { x: 0, y: 0, width: 800, height: 500 })
    expect(candidate.result.status).toBe("committed")
    expect(candidate.panelGroupId).toBe("b-group")
    expect(candidate.layout).toEqual(expect.objectContaining({ version: 1 }))
    expect(candidate.diagnostics.length).toBeGreaterThan(0)
    expect(engine.getPanelLocation("b")).toBe("left")
    expect(listener).not.toHaveBeenCalled()
    expect(engine.commitDockCandidate(candidate).status).toBe("committed")
    expect(engine.getPanelLocation("b")).toBe(candidate.panelGroupId)
    expect(listener).toHaveBeenCalledTimes(1)
    engine.dispose()
  })

  it("rejects stale candidates, restricted targets, positions, and invalid indices atomically", () => {
    const restricted = { ...initial, root: { ...initial.root!, children: [{ ...initial.root!.children[0]!, type: "tabs" as const, acceptsPanels: false }, initial.root!.children[1]!] } }
    const engine = createDockviewEngine({ layout: restricted, panels: [{ id: "a" }, { id: "b" }, { id: "c", allowedDockPositions: ["center"] }, { id: "d", allowedDockPositions: ["center"] }] })
    const before = engine.serialize()
    expect(engine.dispatch({ type: "dockPanel", panelId: "c", targetGroupId: "left", position: "right" })).toMatchObject({ status: "rejected", reason: "target-rejects-panels" })
    expect(engine.dispatch({ type: "dockPanel", panelId: "d", targetGroupId: "right", position: "left" })).toMatchObject({ status: "rejected", reason: "position-not-allowed" })
    expect(engine.dispatch({ type: "dockPanel", panelId: "c", targetGroupId: "right", position: "center", insertionIndex: 99 })).toMatchObject({ status: "rejected", reason: "invalid-insertion-index" })
    const candidate = engine.getDockCandidate({ type: "dockPanel", panelId: "c", targetGroupId: "right", position: "center" }, { x: 0, y: 0, width: 600, height: 400 })
    engine.dispatch({ type: "activatePanel", panelId: "b" })
    expect(engine.commitDockCandidate(candidate)).toMatchObject({ status: "rejected", reason: "stale-candidate" })
    expect(engine.getPanelLocation("c")).toBe("right")
    expect(engine.serialize()).not.toBe(before)
    engine.dispose()
  })

  it("reports infeasible candidate geometry instead of claiming constraints are satisfied", () => {
    const engine = createDockviewEngine({ layout: initial, panels: [{ id: "a", minWidth: 300 }, { id: "b", minWidth: 300 }, { id: "c", minWidth: 300 }, { id: "d" }] })
    const candidate = engine.getDockCandidate({ type: "dockPanel", panelId: "b", targetGroupId: "right", position: "left" }, { x: 0, y: 0, width: 200, height: 300 })
    expect(candidate.result.status).toBe("committed")
    expect(candidate.diagnostics.some(status => !status.feasible)).toBe(true)
    expect(engine.getPanelLocation("b")).toBe("left")
    engine.dispose()
  })

  it("keeps reproducible randomized docking sequences valid after every command", () => {
    const engine = createDockviewEngine({ layout: initial, panels })
    let seed = 91723
    const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 }
    const positions = ["center", "left", "right", "top", "bottom"] as const
    const openedPanelIds = panelIdsFrom(initial.root)
    for (let step = 0; step < 240; step++) {
      const layout = engine.getSnapshot().layout
      const groups = groupsFrom(layout.root)
      const panelId = openedPanelIds[Math.floor(random() * openedPanelIds.length)]!
      const target = groups[Math.floor(random() * groups.length)]!
      engine.dispatch({ type: "dockPanel", panelId, targetGroupId: target.id, position: positions[Math.floor(random() * positions.length)]! })
      const committed = engine.getSnapshot().layout
      expect(validateLayout(committed)).toBeNull()
      const placements = panelIdsFrom(committed.root)
      expect(placements.sort()).toEqual([...openedPanelIds].sort())
      expect(new Set(placements).size).toBe(placements.length)
      const resolved = engine.getResolvedLayout({ x: 0, y: 0, width: 1100, height: 720 })
      const visit = (nodes: typeof resolved): void => nodes.forEach(node => {
        expect([node.rect.x, node.rect.y, node.rect.width, node.rect.height].every(Number.isFinite)).toBe(true)
        expect(node.rect.width).toBeGreaterThanOrEqual(0)
        expect(node.rect.height).toBeGreaterThanOrEqual(0)
        if (node.children) visit(node.children)
      })
      visit(resolved)
    }
    engine.dispose()
  })
})

function groupsFrom(root: DockLayout["root"]): Extract<NonNullable<DockLayout["root"]>, { type: "tabs" }>[] {
  if (!root) return []
  if (root.type === "tabs") return [root]
  return root.children.flatMap(groupsFrom)
}

function panelIdsFrom(root: DockLayout["root"]): string[] {
  return groupsFrom(root).flatMap(group => group.panelIds)
}

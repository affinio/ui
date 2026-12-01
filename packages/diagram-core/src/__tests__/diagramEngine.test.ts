import { describe, expect, it } from "vitest"
import { clampViewportToBounds, createCircularArc, createDiagramEngine, createDiagramInteractionController, deserializeDiagramDocument, deserializeScene, getDiagramTableCellAt, intersectLineSegments, parseSvgPathData, resolveDiagramRulerTicks, resolveDiagramTableLayout, resolveEdgePath, resolveManualOrthogonalPath, resolvePortWorldDirection, resolveTextGlyphOrientation, resolveTransformOrigin, rotatePoint, routeOrthogonalConnector, screenToWorld, serializeScene, subtractRectFromCircle, trimAndJoinLines, trimCircleOutsideRect, trimLineByCrossing, trimSelectionByStroke, validateDiagramScene, worldToScreen, zoomViewportAt } from ".."
import type { DiagramPathSegment, DiagramPoint, DiagramRect, DiagramSceneInput, DiagramTable } from ".."

function pathSegmentEndpoint(segment: DiagramPathSegment, endpoint: "start" | "end"): DiagramPoint {
  if (segment.kind === "line" || segment.kind === "cubic") return segment[endpoint]
  const angle = endpoint === "start" ? segment.startAngle : segment.startAngle + segment.sweepAngle
  return { x: segment.center.x + Math.cos(angle) * segment.radius, y: segment.center.y + Math.sin(angle) * segment.radius }
}

function bindingKey(metadata: unknown): unknown {
  if (typeof metadata !== "object" || metadata === null || !("binding" in metadata)) return undefined
  const binding = metadata.binding
  return typeof binding === "object" && binding !== null && "key" in binding ? binding.key : undefined
}

function expectRectClose(actual: DiagramRect, expected: DiagramRect): void {
  expect(actual.x).toBeCloseTo(expected.x, 8)
  expect(actual.y).toBeCloseTo(expected.y, 8)
  expect(actual.width).toBeCloseTo(expected.width, 8)
  expect(actual.height).toBeCloseTo(expected.height, 8)
}

const scene: DiagramSceneInput = {
  nodes: [
    { id: "n1", kind: "node", x: 0, y: 0, width: 100, height: 60, portIds: ["p1"] },
    { id: "n2", kind: "node", x: 260, y: 0, width: 100, height: 60, portIds: ["p2"] },
  ],
  ports: [
    { id: "p1", kind: "port", nodeId: "n1", x: 100, y: 30 },
    { id: "p2", kind: "port", nodeId: "n2", x: 0, y: 30 },
  ],
  edges: [
    { id: "e1", kind: "edge", source: { kind: "port", portId: "p1" }, target: { kind: "port", portId: "p2" } },
  ],
  texts: [
    { id: "t1", kind: "text", x: 20, y: 100, text: "Label" },
  ],
  shapes: [
    { id: "s1", kind: "shape", shape: "rect", x: 120, y: 80, width: 50, height: 40 },
  ],
  viewport: { x: 0, y: 0, width: 500, height: 300, zoom: 1 },
}

describe("DiagramEngine", () => {
  it("enters nested active groups and scopes click, Shift-click, and marquee selection to direct children", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "member-a", kind: "node", x: 20, y: 20, width: 30, height: 20, portIds: ["member-port"] },
        { id: "member-c", kind: "node", x: 100, y: 20, width: 30, height: 20 },
        { id: "outside", kind: "node", x: 20, y: 20, width: 30, height: 20 },
      ],
      shapes: [{ id: "member-b", kind: "shape", shape: "rect", x: 70, y: 20, width: 20, height: 20 }],
      ports: [{ id: "member-port", kind: "port", nodeId: "member-a", x: 30, y: 10 }],
    })
    engine.dispatch({ type: "groupEntities", id: "inner", ids: ["member-a", "member-b"] })
    engine.dispatch({ type: "groupEntities", id: "outer", ids: ["inner", "member-c"] })
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "outer", rotation: 15 }, { id: "inner", rotation: 90 }] })
    const worldBounds = engine.getGeometrySnapshot("member-a")!.bounds
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(interaction.getActiveGroupId()).toBeNull()
    interaction.pointerDown({ id: 1, point: { x: worldBounds.x + worldBounds.width / 2, y: worldBounds.y + worldBounds.height / 2 } })
    expect(engine.getScene().selection.ids).toEqual(["outer"])
    interaction.pointerUp({ id: 1, point: { x: worldBounds.x + worldBounds.width / 2, y: worldBounds.y + worldBounds.height / 2 } })
    engine.dispatch({ type: "createShape", shape: { id: "overlap-outside", kind: "shape", shape: "rect", x: worldBounds.x, y: worldBounds.y, width: worldBounds.width, height: worldBounds.height } })
    const historyBeforeNavigation = engine.getDiagnostics().undoDepth
    expect(interaction.enterGroup("outer")).toBe(true)
    expect(interaction.enterGroup("inner")).toBe(true)
    expect(interaction.getSnapshot().activeGroupId).toBe("inner")
    expect(engine.getDiagnostics().undoDepth).toBe(historyBeforeNavigation)

    const point = { x: worldBounds.x + worldBounds.width / 2, y: worldBounds.y + worldBounds.height / 2 }
    interaction.pointerDown({ id: 2, point })
    expect(engine.getScene().selection).toEqual({ ids: ["member-a"], primaryId: "member-a" })
    interaction.pointerUp({ id: 2, point })
    const bBounds = engine.getGeometrySnapshot("member-b")!.bounds
    const bPoint = { x: bBounds.x + bBounds.width / 2, y: bBounds.y + bBounds.height / 2 }
    interaction.pointerDown({ id: 3, point: bPoint, shiftKey: true })
    interaction.pointerUp({ id: 3, point: bPoint, shiftKey: true })
    expect(engine.getScene().selection).toEqual({ ids: ["member-a", "member-b"], primaryId: "member-b" })
    interaction.pointerDown({ id: 4, point: bPoint, shiftKey: true })
    interaction.pointerUp({ id: 4, point: bPoint, shiftKey: true })
    expect(engine.getScene().selection).toEqual({ ids: ["member-a"], primaryId: "member-a" })
    interaction.pointerDown({ id: 5, point: bPoint, shiftKey: true })
    interaction.pointerUp({ id: 5, point: bPoint, shiftKey: true })
    const marqueeBounds = [worldBounds, bBounds].reduce((bounds, next) => ({ x: Math.min(bounds.x, next.x), y: Math.min(bounds.y, next.y), width: Math.max(bounds.x + bounds.width, next.x + next.width) - Math.min(bounds.x, next.x), height: Math.max(bounds.y + bounds.height, next.y + next.height) - Math.min(bounds.y, next.y) }))
    interaction.pointerDown({ id: 6, point: { x: marqueeBounds.x - 2, y: marqueeBounds.y - 2 } })
    interaction.pointerMove({ id: 6, point: { x: marqueeBounds.x + marqueeBounds.width + 2, y: marqueeBounds.y + marqueeBounds.height + 2 } })
    interaction.pointerUp({ id: 6, point: { x: marqueeBounds.x + marqueeBounds.width + 2, y: marqueeBounds.y + marqueeBounds.height + 2 } })
    expect(engine.getScene().selection.ids).toEqual(["member-a", "member-b"])
    expect(engine.getScene().selection.ids).not.toContain("outside")
    expect(engine.getScene().selection.ids).not.toContain("inner")
    expect(interaction.exitGroup()).toBe(true)
    expect(interaction.getActiveGroupId()).toBe("outer")
    expect(interaction.exitGroup()).toBe(true)
    expect(interaction.getActiveGroupId()).toBeNull()
    interaction.dispose()
  })

  it("moves only the selected child inside a rotated active group and retains attached port identity through undo/redo", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "host", kind: "node", x: 20, y: 20, width: 30, height: 20, portIds: ["port"] }, { id: "peer", kind: "node", x: 100, y: 20, width: 30, height: 20 }, { id: "outer-peer", kind: "node", x: 200, y: 20, width: 30, height: 20 }],
      ports: [{ id: "port", kind: "port", nodeId: "host", x: 30, y: 10 }],
    })
    engine.dispatch({ type: "groupEntities", id: "inner", ids: ["host", "peer"] })
    engine.dispatch({ type: "groupEntities", id: "outer", ids: ["inner", "outer-peer"] })
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "outer", rotation: 15 }, { id: "inner", rotation: 90 }] })
    const beforeHost = engine.getGeometrySnapshot("host")!.bounds
    const beforePeer = engine.getGeometrySnapshot("peer")!.bounds
    const beforeOuterPeer = engine.getGeometrySnapshot("outer-peer")!.bounds
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(interaction.enterGroup("outer")).toBe(true)
    expect(interaction.enterGroup("inner")).toBe(true)
    const point = { x: beforeHost.x + beforeHost.width / 2, y: beforeHost.y + beforeHost.height / 2 }
    const beforeCancelHistory = engine.getDiagnostics().undoDepth
    interaction.pointerDown({ id: 4, point })
    interaction.pointerMove({ id: 4, point: { x: point.x + 24, y: point.y + 12 } })
    expect(interaction.getPreviewGeometry("host")?.bounds.x).toBeCloseTo(beforeHost.x + 24)
    interaction.cancel()
    expect(engine.getGeometrySnapshot("host")!.bounds).toEqual(beforeHost)
    expect(engine.getDiagnostics().undoDepth).toBe(beforeCancelHistory)
    interaction.pointerDown({ id: 5, point })
    interaction.pointerMove({ id: 5, point: { x: point.x + 24, y: point.y + 12 } })
    expect(interaction.getPreviewGeometry("host")?.bounds.x).toBeCloseTo(beforeHost.x + 24)
    expect(interaction.getPreviewGeometry("peer")?.bounds).toEqual(beforePeer)
    const previewBounds = interaction.getPreviewGeometry("host")!.bounds
    interaction.pointerUp({ id: 5, point: { x: point.x + 24, y: point.y + 12 } })
    expectRectClose(engine.getGeometrySnapshot("host")!.bounds, previewBounds)
    expect(engine.getGeometrySnapshot("host")!.bounds.x).toBeCloseTo(beforeHost.x + 24)
    expectRectClose(engine.getGeometrySnapshot("peer")!.bounds, beforePeer)
    expect(engine.getScene().entities.portsById.get("port")).toMatchObject({ id: "port", nodeId: "host" })
    engine.dispatch({ type: "undo" })
    expectRectClose(engine.getGeometrySnapshot("host")!.bounds, beforeHost)
    expect(engine.getScene().entities.portsById.has("port")).toBe(true)
    engine.dispatch({ type: "redo" })
    expect(engine.getGeometrySnapshot("host")!.bounds.x).toBeCloseTo(beforeHost.x + 24)
    const resizedHost = engine.getScene().entities.nodesById.get("host")!
    const resizeStart = engine.localToWorld("host", { x: resizedHost.x + resizedHost.width, y: resizedHost.y + resizedHost.height })!
    const resizeTransform = engine.resolveWorldTransform("host")!
    const resizeDelta = { x: resizeTransform.a * 10, y: resizeTransform.b * 10 }
    const beforeResizeWidth = resizedHost.width
    expect(interaction.beginResizeHandle("host", "se", { id: 6, point: resizeStart })).toBe(true)
    interaction.pointerMove({ id: 6, point: { x: resizeStart.x + resizeDelta.x, y: resizeStart.y + resizeDelta.y } })
    expect(interaction.getSnapshot().resizePreview?.width).toBeCloseTo(beforeResizeWidth + 10)
    interaction.cancel()
    expect(engine.getScene().entities.nodesById.get("host")?.width).toBe(beforeResizeWidth)
    expect(interaction.beginResizeHandle("host", "se", { id: 7, point: resizeStart })).toBe(true)
    interaction.pointerMove({ id: 7, point: { x: resizeStart.x + resizeDelta.x, y: resizeStart.y + resizeDelta.y } })
    interaction.pointerUp({ id: 7, point: { x: resizeStart.x + resizeDelta.x, y: resizeStart.y + resizeDelta.y } })
    expect(engine.getScene().entities.nodesById.get("host")?.width).toBeCloseTo(beforeResizeWidth + 10)
    const beforeRotatePeer = engine.getGeometrySnapshot("peer")!.bounds
    expect(engine.dispatch({ type: "rotateEntities", entries: [{ id: "host", rotation: 90 }] }).changed).toBe(true)
    expect(engine.getScene().entities.nodesById.get("host")?.rotation).toBe(90)
    expectRectClose(engine.getGeometrySnapshot("peer")!.bounds, beforeRotatePeer)
    expect(engine.getScene().entities.groupsById.get("inner")?.childIds).toEqual(["host", "peer"])
    expectRectClose(engine.getGeometrySnapshot("outer-peer")!.bounds, beforeOuterPeer)
    expect(engine.getScene().entities.portsById.get("port")).toMatchObject({ id: "port", nodeId: "host" })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("host")?.rotation).not.toBe(90)
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.nodesById.get("host")?.rotation).toBe(90)
    engine.dispatch({ type: "deleteEntities", ids: ["inner"] })
    expect(interaction.getActiveGroupId()).toBeNull()
    interaction.dispose()
  })

  it("resolves adaptive physical ruler ticks across negative coordinates and configured origins", async () => {
    const { resolveDiagramRulerTicks } = await import("..")
    const ticks = resolveDiagramRulerTicks({ start: -20, end: 20, zoom: 1, unit: "px", origin: 0, targetTickPx: 10 })
    expect(ticks.some((tick) => tick.world < 0)).toBe(true)
    expect(ticks).toContainEqual(expect.objectContaining({ world: 0, value: 0, major: true }))
    const shifted = resolveDiagramRulerTicks({ start: -3, end: 17, zoom: 1, unit: "px", origin: 5, targetTickPx: 10 })
    expect(shifted).toContainEqual(expect.objectContaining({ world: 5, value: 0, label: "0" }))
    const inches = resolveDiagramRulerTicks({ start: -192, end: 192, zoom: 1, unit: "in", origin: 0, targetTickPx: 96 })
    expect(inches).toContainEqual(expect.objectContaining({ world: -192, value: -2 }))
  })

  it("hit-tests visible guides on their axis and selects and deletes them through the ordinary interaction path", () => {
    const engine = createDiagramEngine({ guides: [
      { id: "vertical-guide", axis: "x", position: 20 },
      { id: "horizontal-guide", axis: "y", position: 35 },
      { id: "hidden-guide", axis: "x", position: 50, visible: false },
      { id: "locked-guide", axis: "y", position: 60, locked: true },
    ] })
    expect(engine.hitTest({ x: 21, y: 100 }, { radius: 2 })).toEqual({ id: "vertical-guide", kind: "guide", distance: 1 })
    expect(engine.hitTest({ x: 100, y: 36 }, { radius: 2 })).toEqual({ id: "horizontal-guide", kind: "guide", distance: 1 })
    expect(engine.hitTest({ x: 50, y: 10 }, { radius: 2 })).toBeNull()
    expect(engine.hitTest({ x: 100, y: 60 }, { radius: 2 })?.id).toBe("locked-guide")
    const pointer = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    pointer.pointerDown({ id: 1, point: { x: 20, y: 12 } })
    pointer.pointerUp({ id: 1, point: { x: 20, y: 12 } })
    expect(engine.getScene().selection).toEqual({ ids: ["vertical-guide"], primaryId: "vertical-guide" })
    expect(engine.canDelete()).toBe(true)
    engine.dispatch({ type: "keyboard", command: "delete" })
    expect(engine.getGuides().some(({ id }) => id === "vertical-guide")).toBe(false)
    engine.dispatch({ type: "undo" })
    expect(engine.getGuides().some(({ id }) => id === "vertical-guide")).toBe(true)
    engine.dispatch({ type: "deleteSelection" })
    expect(engine.getGuides().some(({ id }) => id === "vertical-guide")).toBe(false)
    engine.dispatch({ type: "undo" })
    expect(engine.getGuides().some(({ id }) => id === "vertical-guide")).toBe(true)
    engine.dispatch({ type: "redo" })
    expect(engine.getGuides().some(({ id }) => id === "vertical-guide")).toBe(false)
    engine.dispatch({ type: "setSelection", selection: { ids: ["locked-guide"], primaryId: "locked-guide" } })
    expect(engine.canDelete()).toBe(false)
    engine.dispatch({ type: "keyboard", command: "delete" })
    expect(engine.getGuides().some(({ id }) => id === "locked-guide")).toBe(true)
    pointer.dispose()
  })

  it("keeps ruler steps at or above the configured display-unit minimum", () => {
    const highZoom = resolveDiagramRulerTicks({ start: 0, end: 10, zoom: 100, unit: "mm", worldUnitsPerUnit: 1, targetTickPx: 32 })
    expect(highZoom.length).toBeGreaterThan(0)
    expect(highZoom[1]!.value - highZoom[0]!.value).toBe(1)
    expect(highZoom.every((tick) => Number.isInteger(tick.value))).toBe(true)
    const configured = resolveDiagramRulerTicks({ start: 0, end: 10, zoom: 100, unit: "mm", worldUnitsPerUnit: 1, targetTickPx: 32, minimumTickStep: 2 })
    expect(configured[1]!.value - configured[0]!.value).toBe(2)
  })

  it("serializes user guides, tracks their history, and snaps movement to visible guides", () => {
    const engine = createDiagramEngine({
      viewport: { x: -100, y: -100, width: 500, height: 400, zoom: 1 },
      shapes: [{ id: "guide-shape", kind: "shape", shape: "rect", x: 0, y: 0, width: 20, height: 20 }],
      guides: [{ id: "guide-x", axis: "x", position: 30 }],
    })
    expect(engine.getGuides()).toEqual([expect.objectContaining({ id: "guide-x", axis: "x", position: 30 })])
    engine.dispatch({ type: "setSelection", selection: { ids: ["guide-shape"], primaryId: "guide-shape" } })
    const snapped = engine.snapTranslation(engine.getScene().selection, { x: 8, y: 0 }, { radius: 4 })
    expect(snapped.point.x).toBe(10)
    expect(snapped?.guides.some((guide) => guide.kind === "user-guide")).toBe(true)
    engine.dispatch({ type: "createGuide", guide: { id: "guide-y", axis: "y", position: 25 } })
    expect(engine.getGuides().map(({ id }) => id)).toContain("guide-y")
    const serialized = engine.serialize()
    expect(createDiagramEngine(deserializeScene(serialized)).serialize()).toEqual(serialized)
    engine.dispatch({ type: "undo" })
    expect(engine.getGuides().some(({ id }) => id === "guide-y")).toBe(false)
    engine.dispatch({ type: "redo" })
    expect(engine.getGuides().some(({ id }) => id === "guide-y")).toBe(true)
    engine.dispatch({ type: "updateGuide", id: "guide-x", guide: { locked: true } })
    engine.dispatch({ type: "updateGuide", id: "guide-x", guide: { position: 31 } })
    expect(engine.getGuides().find(({ id }) => id === "guide-x")?.position).toBe(30)
    engine.dispatch({ type: "updateGuide", id: "guide-x", guide: { visible: false } })
    const hiddenGuideSnap = engine.snapTranslation(engine.getScene().selection, { x: 8, y: 0 }, { radius: 4, snapToAlignment: false })
    expect(hiddenGuideSnap.snapped).toBe(false)
    engine.dispatch({ type: "deleteGuide", id: "guide-x" })
    expect(engine.getGuides().some(({ id }) => id === "guide-x")).toBe(true)
  })

  it("resolves independent content presentations without changing authoritative document state", () => {
    const engine = createDiagramEngine({
      texts: [{ id: "label", kind: "text", x: 0, y: 0, text: "Base" }],
      tables: [{ id: "grid", kind: "table", x: 0, y: 0, width: 120, height: 30, rowCount: 1, columnCount: 2, columnWidths: [60, 60], rowHeights: [30], cells: [[{ id: "anchor", text: "Cell" }, { id: "covered", text: "Covered" }]], merges: [{ anchorCellId: "anchor", rowSpan: 1, columnSpan: 2 }] }],
    })
    engine.dispatch({ type: "editText", id: "label", text: "Edited then undone" })
    engine.dispatch({ type: "undo" })
    const serialized = JSON.stringify(engine.serialize())
    const documentRevision = engine.getDocumentRevision()
    const undoAvailable = engine.canUndo()
    const redoAvailable = engine.canRedo()
    let notifications = 0
    const subscription = engine.subscribe(() => { notifications += 1 })
    notifications = 0
    const previewA = { textByEntityId: new Map([["label", "Alternative with a much longer label"]]), textByTableCellId: new Map([["grid", new Map([["anchor", "Preview cell content that wraps"]])]]) }
    const previewB = { textByEntityId: new Map([["label", ""]]), textByTableCellId: new Map([["grid", new Map([["covered", "Ignored covered content"]])]]) }
    expect(engine.getPresentedGeometrySnapshot("label", previewA)?.bounds.width).toBeGreaterThan(engine.getGeometrySnapshot("label")!.bounds.width)
    const layoutA = engine.getPresentedTableLayout("grid", { contentOverrides: previewA })!
    expect(layoutA.visibleCells).toHaveLength(1)
    expect(layoutA.visibleCells[0]?.text).toBe("Preview cell content that wraps")
    expect(layoutA.visibleCells[0]?.coveredCellIds).toContain("covered")
    expect(layoutA.bounds).toEqual(engine.getTableLayout("grid")?.bounds)
    expect(layoutA.visibleCells[0]?.style).toEqual(engine.getTableLayout("grid")?.visibleCells[0]?.style)
    const mutableOverrides = new Map([["anchor", "first"]])
    const cachedFirst = engine.getPresentedTableLayout("grid", { contentOverrides: { textByTableCellId: new Map([["grid", mutableOverrides]]) } })
    mutableOverrides.set("anchor", "second")
    const cachedSecond = engine.getPresentedTableLayout("grid", { contentOverrides: { textByTableCellId: new Map([["grid", mutableOverrides]]) } })
    expect(cachedSecond).not.toBe(cachedFirst)
    expect(cachedSecond?.visibleCells[0]?.text).toBe("second")
    expect(engine.getPresentedTableLayout("grid", { contentOverrides: previewB })?.visibleCells[0]?.text).toBe("Cell")
    expect(engine.getPresentedGeometrySnapshot("label", previewB)?.bounds.width).toBeGreaterThan(0)
    expect(engine.getPresentedGeometrySnapshot("label", { textByEntityId: new Map([["unknown", "ignored"]]) })?.bounds).toEqual(engine.getGeometrySnapshot("label")?.bounds)
    expect(engine.getPresentedTableLayout("grid", { contentOverrides: { textByTableCellId: new Map([["grid", new Map([["missing", "ignored"]])]]) } })?.visibleCells[0]?.text).toBe("Cell")
    expect(JSON.stringify(engine.serialize())).toBe(serialized)
    expect(engine.getDocumentRevision()).toBe(documentRevision)
    expect(engine.canRedo()).toBe(redoAvailable)
    expect(engine.canUndo()).toBe(undoAvailable)
    expect(notifications).toBe(0)
    subscription.unsubscribe()
    const unmerged = createDiagramEngine({ tables: [{ id: "logical", kind: "table", x: 0, y: 0, width: 20, height: 10, rowCount: 1, columnCount: 2, cells: [[{ id: "first", text: "A" }, { id: "second", text: "B" }]], merges: [{ anchorCellId: "first", rowSpan: 1, columnSpan: 2 }] }] })
    unmerged.dispatch({ type: "unmergeTableCell", id: "logical", row: 0, column: 0 })
    expect(unmerged.getPresentedTableLayout("logical", { contentOverrides: { textByTableCellId: new Map([["logical", new Map([["second", "Now active"]])]]) } })?.visibleCells[1]?.text).toBe("Now active")
  })

  it("resolves transform origins and preserves geometry when changing a rotated object's pivot", () => {
    const bounds = { x: -20, y: 10, width: 40, height: 20 }
    expect(resolveTransformOrigin(bounds, { mode: "relative", x: 0, y: 0 })).toEqual({ x: -20, y: 10 })
    expect(resolveTransformOrigin(bounds, { mode: "relative", x: 1, y: 1 })).toEqual({ x: 20, y: 30 })
    expect(resolveTransformOrigin(bounds, { mode: "relative", x: 1.5, y: -0.5 })).toEqual({ x: 40, y: 0 })
    expect(resolveTransformOrigin(bounds, { mode: "absolute", x: 25, y: -4 })).toEqual({ x: 5, y: 6 })
    expect([[0, 0], [.5, 0], [1, 0], [0, .5], [.5, .5], [1, .5], [0, 1], [.5, 1], [1, 1]].map(([x, y]) => resolveTransformOrigin(bounds, { mode: "relative", x: x!, y: y! }))).toEqual([
      { x: -20, y: 10 }, { x: 0, y: 10 }, { x: 20, y: 10 }, { x: -20, y: 20 }, { x: 0, y: 20 }, { x: 20, y: 20 }, { x: -20, y: 30 }, { x: 0, y: 30 }, { x: 20, y: 30 },
    ])

    const engine = createDiagramEngine({
      shapes: [{ id: "pivot", kind: "shape", shape: "rect", x: 10, y: 20, width: 20, height: 10, rotation: 90 }],
    })
    const before = engine.getGeometrySnapshot("pivot")?.bounds
    engine.dispatch({ type: "setTransformOrigin", id: "pivot", transformOrigin: { mode: "relative", x: 0, y: 0.5 } })
    expect(engine.getGeometrySnapshot("pivot")?.bounds).toEqual(before)
    expect(engine.resolveLocalTransformOrigin("pivot")).toEqual({ x: 0, y: 5 })
    expect(engine.resolveWorldTransformOrigin("pivot")).toEqual({ x: 20, y: 15 })
    expect(engine.getTransformOrigin("pivot")).toEqual({ mode: "relative", x: 0, y: 0.5 })
    expect(engine.serialize().shapes[0]?.transformOrigin).toEqual({ mode: "relative", x: 0, y: 0.5 })
    const roundTrip = createDiagramEngine(deserializeScene(engine.serialize()))
    expect(roundTrip.getTransformOrigin("pivot")).toEqual({ mode: "relative", x: 0, y: 0.5 })
    expect(roundTrip.getGeometrySnapshot("pivot")?.bounds).toEqual(before)
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("pivot")?.bounds).toEqual(before)
    expect(engine.getTransformOrigin("pivot")).toBeUndefined()
    engine.dispatch({ type: "redo" })
    expect(engine.getGeometrySnapshot("pivot")?.bounds).toEqual(before)
    engine.dispatch({ type: "setTransformOrigin", id: "pivot", transformOrigin: { mode: "relative", x: 1, y: 1 }, preserveWorldGeometry: false })
    expect(engine.getGeometrySnapshot("pivot")?.bounds).not.toEqual(before)
    expect(() => createDiagramEngine({ shapes: [{ id: "bad-origin", kind: "shape", shape: "rect", x: 0, y: 0, width: 10, height: 10, transformOrigin: { mode: "relative", x: Number.NaN, y: 0 } }] })).toThrow()
  })

  it("keeps attached port and edge world positions when a rotated host origin changes", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "host", kind: "node", x: 10, y: 20, width: 20, height: 10, rotation: 90 }],
      ports: [{ id: "out", kind: "port", nodeId: "host", x: 20, y: 5 }],
      edges: [{ id: "link", kind: "edge", source: { kind: "port", portId: "out" }, target: { kind: "point", point: { x: 60, y: 30 } } }],
    })
    const portBefore = engine.getGeometrySnapshot("out")?.point
    const edgeBefore = engine.getGeometrySnapshot("link")?.path
    engine.dispatch({ type: "setTransformOrigin", id: "host", transformOrigin: { mode: "relative", x: 0, y: 0.5 } })
    expect(engine.getGeometrySnapshot("out")?.point).toEqual(portBefore)
    expect(engine.getGeometrySnapshot("link")?.path).toEqual(edgeBefore)
  })

  it("rotates group members and group-hosted ports around the configured group pivot", () => {
    const engine = createDiagramEngine({
      shapes: [
        { id: "a", kind: "shape", shape: "rect", x: 10, y: 20, width: 20, height: 10 },
        { id: "b", kind: "shape", shape: "rect", x: 40, y: 20, width: 10, height: 10 },
      ],
      groups: [{ id: "g", kind: "group", childIds: ["a", "b"], transformOrigin: { mode: "relative", x: 0, y: 0 } }],
      ports: [{ id: "gp", kind: "port", hostId: "g", anchor: { kind: "local", x: 30, y: 0 } }],
    })
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "g", rotation: 90 }] })
    expect(engine.getGeometrySnapshot("a")?.bounds.x).toBeCloseTo(0, 8)
    expect(engine.getGeometrySnapshot("a")?.bounds).toMatchObject({ y: 20, width: 10, height: 20 })
    expect(engine.getGeometrySnapshot("gp")?.point?.x).toBeCloseTo(10, 8)
    expect(engine.getGeometrySnapshot("gp")?.point?.y).toBeCloseTo(50, 8)
  })

  it("retains group transforms and composes nested groups without rewriting member-local geometry", () => {
    const engine = createDiagramEngine({
      shapes: [
        { id: "a", kind: "shape", shape: "rect", x: 10, y: 20, width: 20, height: 10 },
        { id: "b", kind: "shape", shape: "rect", x: 40, y: 20, width: 10, height: 10 },
        { id: "c", kind: "shape", shape: "rect", x: 80, y: 20, width: 10, height: 10 },
      ],
    })
    engine.dispatch({ type: "groupEntities", id: "inner", ids: ["a", "b"] })
    const localBefore = engine.getScene().entities.shapesById.get("a")
    const before = engine.getGeometrySnapshot("a")!.bounds
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "inner", rotation: 90 }] })
    expect(engine.getScene().entities.shapesById.get("a")).toEqual(localBefore)
    expect(engine.getGeometrySnapshot("a")!.bounds).not.toEqual(before)
    const rotatedX = engine.getGeometrySnapshot("a")!.bounds.x
    engine.dispatch({ type: "groupEntities", id: "outer", ids: ["inner", "c"] })
    const nestedBefore = engine.getScene().entities.shapesById.get("a")
    engine.dispatch({ type: "moveEntities", ids: ["outer"], delta: { x: 7, y: -3 } })
    expect(engine.getScene().entities.shapesById.get("a")).toEqual(nestedBefore)
    expect(engine.getGeometrySnapshot("a")!.bounds.x).toBeCloseTo(rotatedX + 7, 8)
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "outer", rotation: 45 }] })
    expect(engine.getScene().entities.shapesById.get("a")).toEqual(nestedBefore)
    expect(engine.getGeometrySnapshot("a")!.parentTransform).toBeDefined()
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("a")!.bounds.x).toBeCloseTo(rotatedX + 7, 8)
    const restored = createDiagramEngine(engine.serialize())
    expect(restored.getParentGroupId("inner")).toBe("outer")
    expect(restored.getGeometrySnapshot("a")!.bounds).toEqual(engine.getGeometrySnapshot("a")!.bounds)
    const beforeUngroup = ["a", "b", "c"].map((id) => engine.getGeometrySnapshot(id)!.bounds)
    engine.dispatch({ type: "ungroupEntities", ids: ["outer"] })
    expect(engine.getScene().entities.groupsById.has("outer")).toBe(false)
    expect(engine.getParentGroupId("inner")).toBeNull()
    ;["a", "b", "c"].forEach((id, index) => {
      const bounds = engine.getGeometrySnapshot(id)!.bounds
      expect(bounds.x).toBeCloseTo(beforeUngroup[index]!.x, 8)
      expect(bounds.y).toBeCloseTo(beforeUngroup[index]!.y, 8)
    })
    engine.dispatch({ type: "undo" })
    expect(engine.getParentGroupId("inner")).toBe("outer")
  })

  it("normalizes safe legacy baked groups to retained identity while preserving world geometry and metadata", () => {
    const legacy = {
      shapes: [
        { id: "old-a", kind: "shape" as const, shape: "rect", x: 20, y: 30, width: 18, height: 9, metadata: { role: "body" } },
        { id: "old-b", kind: "shape" as const, shape: "rect", x: 51, y: 34, width: 6, height: 11 },
      ],
      groups: [{ id: "old-group", kind: "group" as const, childIds: ["old-a", "old-b"], rotation: 90, flipX: true, transformOrigin: { mode: "absolute" as const, x: 4, y: 7 }, metadata: { source: "legacy" } }],
    }
    const before = createDiagramEngine(legacy)
    const beforeBounds = ["old-a", "old-b"].map((id) => before.getGeometrySnapshot(id)?.bounds)
    const restored = createDiagramEngine(deserializeScene(serializeScene(before.getScene())))
    expect(restored.getScene().entities.groupsById.get("old-group")).toMatchObject({ x: 0, y: 0, rotation: 0, flipX: false, flipY: false, transformOrigin: legacy.groups[0]!.transformOrigin, metadata: { source: "legacy" } })
    expect(["old-a", "old-b"].map((id) => restored.getGeometrySnapshot(id)?.bounds)).toEqual(beforeBounds)
    expect(restored.getScene().entities.shapesById.get("old-a")?.metadata).toEqual({ role: "body" })
  })

  it("keeps legacy groups with attached descendant connectors on the compatibility path", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "legacy-host", kind: "node", x: 10, y: 10, width: 20, height: 20 }],
      shapes: [{ id: "legacy-shape", kind: "shape", shape: "rect", x: 50, y: 10, width: 12, height: 12 }],
      ports: [{ id: "legacy-port", kind: "port", nodeId: "legacy-host", x: 20, y: 10 }],
      edges: [{ id: "legacy-edge", kind: "edge", source: { kind: "port", portId: "legacy-port" }, target: { kind: "point", point: { x: 60, y: 16 } } }],
      groups: [{ id: "legacy-attached", kind: "group", childIds: ["legacy-host", "legacy-shape", "legacy-edge"], metadata: { source: "old-format" } }],
    })
    const before = engine.getGeometrySnapshot("legacy-edge")!.path
    expect(engine.getScene().entities.groupsById.get("legacy-attached")).toMatchObject({ metadata: { source: "old-format" } })
    expect(engine.getScene().entities.groupsById.get("legacy-attached")).not.toHaveProperty("x")
    const restored = createDiagramEngine(deserializeScene(engine.serialize()))
    expect(restored.getScene().entities.groupsById.get("legacy-attached")).not.toHaveProperty("x")
    expect(restored.getGeometrySnapshot("legacy-edge")!.path).toEqual(before)
    expect(restored.getGeometrySnapshot("legacy-port")!.point).toEqual(engine.getGeometrySnapshot("legacy-port")!.point)
  })

  it("reparents through rotated and reflected groups without rewriting intrinsic geometry and undoes atomically", () => {
    const engine = createDiagramEngine({
      shapes: [
        { id: "moving", kind: "shape", shape: "rect", x: 20, y: 30, width: 25, height: 12, metadata: { tag: "kept" } },
        { id: "source-peer", kind: "shape", shape: "rect", x: 60, y: 20, width: 10, height: 10 },
        { id: "target-a", kind: "shape", shape: "rect", x: 150, y: 40, width: 10, height: 10 },
        { id: "target-b", kind: "shape", shape: "rect", x: 180, y: 50, width: 10, height: 10 },
      ],
      ports: [
        { id: "source-port", kind: "port", hostId: "source", anchor: { kind: "local", x: 2, y: 3 } },
        { id: "target-port", kind: "port", hostId: "target", anchor: { kind: "local", x: 4, y: 5 } },
      ],
      groups: [
        { id: "source", kind: "group", childIds: ["moving", "source-peer"], x: 7, y: -11, rotation: 35 },
        { id: "target", kind: "group", childIds: ["target-a", "target-b"], x: -15, y: 20, rotation: 120, flipX: true },
      ],
    })
    const original = engine.getScene().entities.shapesById.get("moving")!
    const before = engine.getGeometrySnapshot("moving")!.bounds
    const sourceSiblingBefore = engine.getGeometrySnapshot("source-peer")!.bounds
    const sourcePortBefore = engine.getGeometrySnapshot("source-port")!.point!
    const targetPortBefore = engine.getGeometrySnapshot("target-port")!.point!
    const result = engine.dispatch({ type: "reparentEntity", id: "moving", parentId: "target" })
    expect(result.changed).toBe(true)
    expect(engine.getParentGroupId("moving")).toBe("target")
    expect(engine.getScene().entities.groupsById.get("source")?.childIds).toEqual(["source-peer"])
    expect(engine.getScene().entities.shapesById.get("moving")).toMatchObject({ x: original.x, y: original.y, width: original.width, height: original.height, metadata: original.metadata })
    expect(engine.getGeometrySnapshot("moving")!.bounds.x).toBeCloseTo(before.x, 7)
    expect(engine.getGeometrySnapshot("moving")!.bounds.y).toBeCloseTo(before.y, 7)
    expect(engine.getGeometrySnapshot("source-peer")!.bounds.x).toBeCloseTo(sourceSiblingBefore.x, 7)
    expect(engine.getGeometrySnapshot("source-peer")!.bounds.y).toBeCloseTo(sourceSiblingBefore.y, 7)
    expect(engine.getGeometrySnapshot("source-port")!.point!.x).toBeCloseTo(sourcePortBefore.x, 7)
    expect(engine.getGeometrySnapshot("source-port")!.point!.y).toBeCloseTo(sourcePortBefore.y, 7)
    expect(engine.getGeometrySnapshot("target-port")!.point!.x).toBeCloseTo(targetPortBefore.x, 7)
    expect(engine.getGeometrySnapshot("target-port")!.point!.y).toBeCloseTo(targetPortBefore.y, 7)
    const committed = engine.getGeometrySnapshot("moving")!.bounds
    engine.dispatch({ type: "undo" })
    expect(engine.getParentGroupId("moving")).toBe("source")
    expect(engine.getGeometrySnapshot("moving")!.bounds.x).toBeCloseTo(before.x, 7)
    engine.dispatch({ type: "redo" })
    expect(engine.getGeometrySnapshot("moving")!.bounds.x).toBeCloseTo(committed.x, 7)
    expect(engine.getGeometrySnapshot("moving")!.bounds.y).toBeCloseTo(committed.y, 7)
  })

  it("reparents root and nested groups while preserving descendants and rejects cycles atomically", () => {
    const engine = createDiagramEngine({
      shapes: [
        { id: "leaf", kind: "shape", shape: "rect", x: 10, y: 15, width: 12, height: 8 },
        { id: "sibling-a", kind: "shape", shape: "rect", x: 40, y: 10, width: 10, height: 10 },
        { id: "sibling-b", kind: "shape", shape: "rect", x: 120, y: 40, width: 10, height: 10 },
        { id: "target-a1", kind: "shape", shape: "rect", x: 180, y: 25, width: 10, height: 10 },
        { id: "target-a2", kind: "shape", shape: "rect", x: 210, y: 40, width: 10, height: 10 },
      ],
      groups: [
        { id: "inner", kind: "group", childIds: ["leaf", "sibling-a"], x: 4, y: 8, rotation: 17 },
        { id: "source", kind: "group", childIds: ["inner", "sibling-b"], x: -9, y: 12, rotation: 28 },
        { id: "target-a", kind: "group", childIds: ["target-a1", "target-a2"], x: 160, y: -30, rotation: 73, flipY: true },
      ],
    })
    const beforeLeaf = engine.getGeometrySnapshot("leaf")!.bounds
    const beforeInner = engine.getGeometrySnapshot("inner")!.bounds
    expect(engine.dispatch({ type: "reparentEntity", id: "inner", parentId: "target-a" }).changed).toBe(true)
    expect(engine.getParentGroupId("inner")).toBe("target-a")
    expect(engine.getGeometrySnapshot("leaf")!.bounds.x).toBeCloseTo(beforeLeaf.x, 7)
    expect(engine.getGeometrySnapshot("leaf")!.bounds.y).toBeCloseTo(beforeLeaf.y, 7)
    expect(engine.getGeometrySnapshot("inner")!.bounds.x).toBeCloseTo(beforeInner.x, 7)
    expect(engine.getGeometrySnapshot("inner")!.bounds.y).toBeCloseTo(beforeInner.y, 7)
    const rejected = engine.dispatch({ type: "reparentEntity", id: "target-a", parentId: "inner" })
    expect(rejected.changed).toBe(false)
    expect(engine.getParentGroupId("inner")).toBe("target-a")
    expect(engine.dispatch({ type: "reparentEntity", id: "inner", parentId: null }).changed).toBe(true)
    expect(engine.getParentGroupId("inner")).toBeNull()
    engine.dispatch({ type: "undo" })
    expect(engine.getParentGroupId("inner")).toBe("target-a")
    engine.dispatch({ type: "undo" })
    expect(engine.getParentGroupId("inner")).toBe("source")
    engine.dispatch({ type: "redo" })
    expect(engine.getParentGroupId("inner")).toBe("target-a")
    const restored = createDiagramEngine(deserializeScene(engine.serialize()))
    expect(restored.getGeometrySnapshot("leaf")!.bounds.x).toBeCloseTo(engine.getGeometrySnapshot("leaf")!.bounds.x, 7)
    expect(restored.getGeometrySnapshot("leaf")!.bounds.y).toBeCloseTo(engine.getGeometrySnapshot("leaf")!.bounds.y, 7)
  })

  it("keeps child-owned port identities and attached connector endpoints through reparenting", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "host", kind: "node", x: 12, y: 14, width: 20, height: 16, metadata: { owner: "preserve" } }],
      shapes: [
        { id: "source-peer", kind: "shape", shape: "rect", x: 50, y: 10, width: 10, height: 10 },
        { id: "target-a", kind: "shape", shape: "rect", x: 120, y: 20, width: 12, height: 12 },
        { id: "target-b", kind: "shape", shape: "rect", x: 160, y: 40, width: 12, height: 12 },
      ],
      ports: [{ id: "host-port", kind: "port", nodeId: "host", x: 20, y: 8, metadata: { anchor: "stable" } }],
      edges: [{ id: "attached", kind: "edge", source: { kind: "port", portId: "host-port" }, target: { kind: "point", point: { x: 220, y: 90 } } }],
      groups: [
        { id: "source", kind: "group", childIds: ["host", "source-peer"], x: -7, y: 9, rotation: 22 },
        { id: "target", kind: "group", childIds: ["target-a", "target-b"], x: 4, y: -11, rotation: 113, flipY: true },
      ],
    })
    const portBefore = engine.getGeometrySnapshot("host-port")!.point!
    const edgeBefore = engine.getGeometrySnapshot("attached")!.path
    expect(engine.dispatch({ type: "reparentEntity", id: "host", parentId: "target" }).changed).toBe(true)
    expect(engine.getGeometrySnapshot("host-port")!.point!.x).toBeCloseTo(portBefore.x, 7)
    expect(engine.getGeometrySnapshot("host-port")!.point!.y).toBeCloseTo(portBefore.y, 7)
    expect(engine.getGeometrySnapshot("attached")!.path?.[0]?.x).toBeCloseTo(edgeBefore?.[0]?.x ?? 0, 7)
    expect(engine.getGeometrySnapshot("attached")!.path?.[0]?.y).toBeCloseTo(edgeBefore?.[0]?.y ?? 0, 7)
    expect(engine.getScene().entities.portsById.get("host-port")?.metadata).toEqual({ anchor: "stable" })
    expect(engine.getScene().entities.nodesById.get("host")?.metadata).toEqual({ owner: "preserve" })
    engine.dispatch({ type: "undo" })
    expect(engine.getParentGroupId("host")).toBe("source")
    expect(engine.getGeometrySnapshot("host-port")!.point!.x).toBeCloseTo(portBefore.x, 7)
  })

  it("keeps surviving groups and retained state when children are deleted, including empty groups", () => {
    const engine = createDiagramEngine({
      shapes: [{ id: "delete-me", kind: "shape", shape: "rect", x: 1, y: 2, width: 10, height: 8 }, { id: "keep-me", kind: "shape", shape: "rect", x: 30, y: 20, width: 10, height: 8 }],
      ports: [{ id: "group-port", kind: "port", hostId: "survivor", anchor: { kind: "local", x: 2, y: 3 } }],
      groups: [{ id: "survivor", kind: "group", childIds: ["delete-me", "keep-me"], x: 0, y: 0, rotation: 25, transformOrigin: { mode: "absolute", x: -3, y: 4 }, metadata: { retained: true } }],
    })
    const before = engine.getGeometrySnapshot("keep-me")!.bounds
    const portBefore = engine.getGeometrySnapshot("group-port")!.point!
    expect(engine.dispatch({ type: "deleteEntities", ids: ["delete-me"] }).changed).toBe(true)
    expect(engine.getScene().entities.groupsById.get("survivor")).toMatchObject({ childIds: ["keep-me"], rotation: 25, transformOrigin: { mode: "absolute", x: -3, y: 4 }, metadata: { retained: true } })
    const afterDelete = engine.getGeometrySnapshot("keep-me")!.bounds
    expect(afterDelete.x).toBeCloseTo(before.x, 7)
    expect(afterDelete.y).toBeCloseTo(before.y, 7)
    expect(afterDelete.width).toBeCloseTo(before.width, 7)
    expect(afterDelete.height).toBeCloseTo(before.height, 7)
    expect(engine.getGeometrySnapshot("group-port")!.point!.x).toBeCloseTo(portBefore.x, 7)
    expect(engine.getGeometrySnapshot("group-port")!.point!.y).toBeCloseTo(portBefore.y, 7)
    expect(engine.dispatch({ type: "deleteEntities", ids: ["keep-me"] }).changed).toBe(false)
    expect(engine.getScene().entities.groupsById.get("survivor")?.childIds).toEqual(["keep-me"])
    expect(engine.dispatch({ type: "deleteEntities", ids: ["survivor"] }).changed).toBe(true)
    expect(engine.getScene().entities.groupsById.has("survivor")).toBe(false)
    expect(engine.getScene().entities.portsById.has("group-port")).toBe(false)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.groupsById.get("survivor")?.childIds).toEqual(["keep-me"])
  })

  it("preserves pivot and text-policy geometry through retained parent reflection and ungroup", () => {
    const engine = createDiagramEngine({
      texts: [{ id: "readable", kind: "text", x: 15, y: 25, width: 40, height: 12, text: "Readable", orientationPolicy: "keep-readable", rotation: 25 }, { id: "horizontal", kind: "text", x: 15, y: 45, width: 40, height: 12, text: "Horizontal", orientationPolicy: "keep-horizontal" }],
      shapes: [{ id: "box", kind: "shape", shape: "rect", x: 10, y: 10, width: 70, height: 60 }],
    })
    engine.dispatch({ type: "groupEntities", id: "g", ids: ["readable", "horizontal", "box"] })
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "g", rotation: 135 }] })
    engine.dispatch({ type: "flipEntities", ids: ["g"], axis: "horizontal" })
    const readable = engine.getGeometrySnapshot("readable")!
    const horizontal = engine.getGeometrySnapshot("horizontal")!
    expect(readable.flipX).toBe(false)
    expect(readable.flipY).toBe(false)
    const glyphAngle = Math.atan2(readable.parentTransform!.b, readable.parentTransform!.a) * 180 / Math.PI
    expect(glyphAngle).toBeCloseTo(20, 8)
    expect(horizontal.flipX).toBe(false)
    expect(horizontal.flipY).toBe(false)
    expect(horizontal.rotation).toBe(0)
    const before = ["readable", "horizontal", "box"].map((id) => engine.getGeometrySnapshot(id)!.bounds)
    engine.dispatch({ type: "ungroupEntities", ids: ["g"] })
    const after = ["readable", "horizontal", "box"].map((id) => engine.getGeometrySnapshot(id)!.bounds)
    after.forEach((bounds, index) => {
      expect(bounds.x).toBeCloseTo(before[index]!.x, 8)
      expect(bounds.y).toBeCloseTo(before[index]!.y, 8)
      expect(bounds.width).toBeCloseTo(before[index]!.width, 8)
      expect(bounds.height).toBeCloseTo(before[index]!.height, 8)
    })
  })

  it("preserves descendant and port world positions when editing a retained group pivot", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "host", kind: "node", x: 10, y: 20, width: 20, height: 10 }, { id: "peer", kind: "node", x: 80, y: 20, width: 20, height: 10 }],
      ports: [{ id: "out", kind: "port", nodeId: "host", x: 20, y: 5 }],
      edges: [{ id: "link", kind: "edge", source: { kind: "port", portId: "out" }, target: { kind: "point", point: { x: 130, y: 30 } } }],
    })
    engine.dispatch({ type: "groupEntities", id: "g", ids: ["host", "peer"] })
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "g", rotation: 37 }] })
    const world = ["host", "peer", "out", "link"].map((id) => engine.getGeometrySnapshot(id))
    engine.dispatch({ type: "setTransformOrigin", id: "g", transformOrigin: { mode: "absolute", x: 100, y: -20 } })
    const afterPivot = ["host", "peer", "out", "link"].map((id) => engine.getGeometrySnapshot(id))
    afterPivot.forEach((geometry, index) => {
      const before = world[index]!
      expect(geometry?.bounds.x).toBeCloseTo(before.bounds.x, 8)
      expect(geometry?.bounds.y).toBeCloseTo(before.bounds.y, 8)
      expect(geometry?.bounds.width).toBeCloseTo(before.bounds.width, 8)
      expect(geometry?.bounds.height).toBeCloseTo(before.bounds.height, 8)
      if (geometry?.point && before.point) {
        expect(geometry.point.x).toBeCloseTo(before.point.x, 8)
        expect(geometry.point.y).toBeCloseTo(before.point.y, 8)
      }
    })
    const local = { x: 12, y: 8 }
    const worldPoint = engine.localToWorld("host", local)!
    const roundTrip = engine.worldToLocal("host", worldPoint)!
    expect(roundTrip.x).toBeCloseTo(local.x, 10)
    expect(roundTrip.y).toBeCloseTo(local.y, 10)
    expect(engine.getParentGroupId("host")).toBe("g")
    expect(engine.getGroupChildren("g")).toEqual(["host", "peer"])
  })

  it("keeps repeated nested group pivot and inverse transforms numerically stable", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "host", kind: "node", x: 10.25, y: 20.5, width: 20, height: 10 }, { id: "peer", kind: "node", x: 80.5, y: 20.25, width: 20, height: 10 }],
      ports: [{ id: "out", kind: "port", nodeId: "host", x: 20, y: 5 }],
    })
    engine.dispatch({ type: "groupEntities", id: "inner", ids: ["host"] })
    engine.dispatch({ type: "groupEntities", id: "outer", ids: ["inner", "peer"] })
    const localBefore = engine.getScene().entities.nodesById.get("host")
    const localPortBefore = engine.getScene().entities.portsById.get("out")
    const worldBefore = ["host", "peer", "out"].map((id) => engine.getGeometrySnapshot(id)!)

    for (let cycle = 0; cycle < 12; cycle += 1) {
      engine.dispatch({ type: "setTransformOrigin", id: "outer", transformOrigin: { mode: "absolute", x: 100 + cycle, y: -20 - cycle } })
      engine.dispatch({ type: "rotateEntities", entries: [{ id: "outer", rotation: 37 + cycle }] })
      engine.dispatch({ type: "rotateEntities", entries: [{ id: "outer", rotation: 0 }] })
      engine.dispatch({ type: "flipEntities", ids: ["outer"], axis: "horizontal" })
      engine.dispatch({ type: "flipEntities", ids: ["outer"], axis: "horizontal" })
      engine.dispatch({ type: "setTransformOrigin", id: "outer", transformOrigin: { mode: "relative", x: 0.5, y: 0.5 } })
    }

    expect(engine.getScene().entities.nodesById.get("host")).toEqual(localBefore)
    expect(engine.getScene().entities.portsById.get("out")).toEqual(localPortBefore)
    for (const [index, id] of ["host", "peer", "out"].entries()) {
      const after = engine.getGeometrySnapshot(id)!
      const before = worldBefore[index]!
      expect(after.bounds.x).toBeCloseTo(before.bounds.x, 8)
      expect(after.bounds.y).toBeCloseTo(before.bounds.y, 8)
      expect(after.bounds.width).toBeCloseTo(before.bounds.width, 8)
      expect(after.bounds.height).toBeCloseTo(before.bounds.height, 8)
      if (after.point && before.point) {
        expect(after.point.x).toBeCloseTo(before.point.x, 8)
        expect(after.point.y).toBeCloseTo(before.point.y, 8)
      }
    }
  })
  it("resolves readable and horizontal text orientation deterministically and updates it undoably", () => {
    const readable = (degrees: number) => resolveTextGlyphOrientation(degrees, false, false, "keep-readable").rotation
    expect([0, 45, 90, 135, 180, 225, 270, 315].map(readable)).toEqual([0, 45, 90, -45, 0, 45, 90, -45])
    expect(readable(-90)).toBe(90)
    expect(readable(-135)).toBe(45)
    expect(resolveTextGlyphOrientation(23, true, false, "keep-readable")).toMatchObject({ rotation: 23, flipX: false, flipY: false })
    expect(resolveTextGlyphOrientation(45, true, true, "keep-readable").rotation).toBe(45)
    expect(resolveTextGlyphOrientation(135, false, false, "keep-horizontal")).toMatchObject({ rotation: 0, flipX: false, flipY: false })

    const engine = createDiagramEngine({ texts: [{ id: "label", kind: "text", x: 10, y: 20, text: "A", rotation: 180 }] })
    engine.dispatch({ type: "updateEntities", updates: [{ id: "label", orientationPolicy: "keep-readable" }] })
    expect(engine.getGeometrySnapshot("label")).toMatchObject({ rotation: 0, flipX: false, flipY: false })
    expect(engine.serialize().texts[0]?.orientationPolicy).toBe("keep-readable")
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.textsById.get("label")?.orientationPolicy).toBeUndefined()
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.textsById.get("label")?.orientationPolicy).toBe("keep-readable")
  })
  it("trims the stroke-selected endpoint arms at intersections between selected shapes", () => {
    const engine = createDiagramEngine({ shapes: [
      { id: "horizontal", kind: "shape", shape: "line", x: 0, y: 50, width: 100, height: 0 },
      { id: "vertical", kind: "shape", shape: "line", x: 50, y: 0, width: 0, height: 100 },
    ] })
    const before = engine.serialize()
    const stroke = [{ x: 25, y: 25 }, { x: 75, y: 25 }, { x: 75, y: 75 }]
    const result = trimSelectionByStroke(before, {
      targetIds: ["horizontal", "vertical"],
      boundaryIds: ["horizontal", "vertical"],
      stroke,
      tolerance: 0.01,
      extent: "crossing-side-to-endpoint",
    })

    expect(result).toMatchObject({ ok: true, status: "applied", updates: [{ id: "horizontal" }, { id: "vertical" }] })
    expect(result.targets.find((target) => target.id === "horizontal")).toMatchObject({
      sweepCrossings: [{ x: 75, y: 50 }],
      boundaryIntersections: [{ point: { x: 50, y: 50 }, boundaryId: "vertical" }],
      retained: [{ segments: [{ kind: "line", start: { x: 0, y: 50 }, end: { x: 50, y: 50 } }], closed: false }],
      removed: [{ segments: [{ kind: "line", start: { x: 50, y: 50 }, end: { x: 100, y: 50 } }], closed: false }],
    })
    expect(result.targets.find((target) => target.id === "vertical")).toMatchObject({
      sweepCrossings: [{ x: 50, y: 25 }],
      boundaryIntersections: [{ point: { x: 50, y: 50 }, boundaryId: "horizontal" }],
      retained: [{ segments: [{ kind: "line", start: { x: 50, y: 50 }, end: { x: 50, y: 100 } }], closed: false }],
      removed: [{ segments: [{ kind: "line", start: { x: 50, y: 0 }, end: { x: 50, y: 50 } }], closed: false }],
    })
    for (const target of result.targets.filter((entry) => entry.changed)) {
      const previewEngine = createDiagramEngine({ shapes: [target.preview!] })
      expect(previewEngine.getGeometrySnapshot(target.id)?.pathContours).toEqual(target.retained)
    }
    engine.dispatchBatch(result.updates)
    expect(engine.getGeometrySnapshot("horizontal")?.path).toEqual([{ x: 0, y: 50 }, { x: 50, y: 50 }])
    expect(engine.getGeometrySnapshot("vertical")?.path).toEqual([{ x: 50, y: 50 }, { x: 50, y: 100 }])
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    engine.dispatch({ type: "undo" })
    expect(engine.serialize()).toEqual(before)
  })

  it("allows selected paths to bound each other during partial sweep Trim", () => {
    const engine = createDiagramEngine({ shapes: [
      { id: "horizontal", kind: "shape", shape: "line", x: 0, y: 50, width: 100, height: 0, metadata: { stroke: "blue" } },
      { id: "vertical", kind: "shape", shape: "line", x: 50, y: 0, width: 0, height: 100, metadata: { stroke: "red" } },
    ] })
    const before = engine.serialize()
    const verticalBefore = engine.getScene().entities.shapesById.get("vertical")
    const stroke = [{ x: 30, y: 60 }, { x: 30, y: 40 }]
    const result = trimSelectionByStroke(before, { targetIds: ["horizontal", "vertical"], stroke, tolerance: 0.01 })

    expect(result).toMatchObject({ ok: true, status: "partial", updates: [{ type: "updateShapePath", id: "horizontal", worldSpace: true }] })
    expect(result.targets.find((target) => target.id === "horizontal")).toMatchObject({ changed: true, sweepCrossings: [{ x: 30, y: 50 }], boundaryIntersections: [{ point: { x: 50, y: 50 }, boundaryId: "vertical" }] })
    expect(result.targets.find((target) => target.id === "vertical")).toMatchObject({ changed: false, finding: { code: "no-intersection" } })
    expect(result.updates[0]?.pathContours).toEqual([
      { segments: [{ kind: "line", start: { x: 0, y: 50 }, end: { x: 30, y: 50 } }], closed: false },
      { segments: [{ kind: "line", start: { x: 50, y: 50 }, end: { x: 100, y: 50 } }], closed: false },
    ])

    const explicit = trimSelectionByStroke(before, { targetIds: ["horizontal", "vertical"], boundaryIds: ["horizontal", "vertical"], stroke, tolerance: 0.01 })
    expect(explicit.status).toBe("partial")
    expect(explicit.updates).toEqual(result.updates)

    expect(engine.dispatchBatch(result.updates)).toMatchObject({ ok: true, changed: true, affectedIds: ["horizontal"] })
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    expect(engine.getScene().entities.shapesById.get("vertical")).toBe(verticalBefore)
    engine.dispatch({ type: "undo" })
    expect(engine.serialize()).toEqual(before)
    engine.dispatch({ type: "redo" })
    expect(engine.getGeometrySnapshot("horizontal")?.pathContours).toEqual(createDiagramEngine({ shapes: [result.targets.find((target) => target.id === "horizontal")!.preview!] }).getGeometrySnapshot("horizontal")?.pathContours)
  })

  it("uses DiagramEdge routes as automatic and explicit trim boundaries without trimming edges", () => {
    const engine = createDiagramEngine({
      shapes: [{ id: "target", kind: "shape", shape: "line", x: 0, y: 20, width: 100, height: 0 }],
      edges: [{ id: "boundary-edge", kind: "edge", source: { kind: "point", point: { x: 70, y: 0 } }, target: { kind: "point", point: { x: 70, y: 40 } } }],
    })
    const before = engine.serialize()
    const edgeBefore = engine.getScene().entities.edgesById.get("boundary-edge")
    const input = { targetIds: ["target"], stroke: [{ x: 30, y: 40 }, { x: 30, y: 0 }], tolerance: 0.01 }
    const automatic = trimSelectionByStroke(before, input)
    expect(automatic.targets[0]).toMatchObject({
      changed: true,
      boundaryIntersections: [{ point: { x: 70, y: 20 }, boundaryId: "boundary-edge" }],
      retained: [
        { segments: [{ kind: "line", start: { x: 0, y: 20 }, end: { x: 30, y: 20 } }], closed: false },
        { segments: [{ kind: "line", start: { x: 70, y: 20 }, end: { x: 100, y: 20 } }], closed: false },
      ],
    })
    const explicit = trimSelectionByStroke(before, { ...input, boundaryIds: ["boundary-edge"] })
    expect(explicit.targets[0]?.boundaryIntersections).toEqual(automatic.targets[0]?.boundaryIntersections)
    engine.dispatchBatch(automatic.updates)
    expect(engine.getScene().entities.edgesById.get("boundary-edge")).toBe(edgeBefore)
    expect(engine.getScene().entities.edgesById.get("boundary-edge")?.source).toEqual({ kind: "point", point: { x: 70, y: 0 } })
    const edgeTarget = trimSelectionByStroke(before, { targetIds: ["boundary-edge"], stroke: input.stroke, tolerance: input.tolerance, boundaryIds: ["target"] })
    expect(edgeTarget.targets[0]).toMatchObject({ changed: false, finding: { code: "connected-edge" } })
  })

  it("uses edge routes for both-side trim while leaving edge geometry unchanged", () => {
    const engine = createDiagramEngine({
      shapes: [{ id: "target", kind: "shape", shape: "line", x: 0, y: 20, width: 100, height: 0 }],
      edges: [
        { id: "left-edge", kind: "edge", source: { kind: "point", point: { x: 20, y: 0 } }, target: { kind: "point", point: { x: 20, y: 40 } } },
        { id: "right-edge", kind: "edge", source: { kind: "point", point: { x: 80, y: 0 } }, target: { kind: "point", point: { x: 80, y: 40 } } },
      ],
    })
    const before = engine.serialize()
    const edgeBefore = [...engine.getScene().entities.edgesById.values()]
    const result = trimSelectionByStroke(before, { targetIds: ["target"], stroke: [{ x: 50, y: 40 }, { x: 50, y: 0 }], tolerance: 0.01, side: "both" })
    expect(result.targets[0]).toMatchObject({
      changed: true,
      boundaryIntersections: [
        { point: { x: 80, y: 20 }, boundaryId: "right-edge" },
        { point: { x: 20, y: 20 }, boundaryId: "left-edge" },
      ],
      retained: [
        { segments: [{ kind: "line", start: { x: 0, y: 20 }, end: { x: 20, y: 20 } }], closed: false },
        { segments: [{ kind: "line", start: { x: 80, y: 20 }, end: { x: 100, y: 20 } }], closed: false },
      ],
    })
    engine.dispatchBatch(result.updates)
    expect([...engine.getScene().entities.edgesById.values()]).toEqual(edgeBefore)
  })

  it("supports trim extent beyond the selected boundary with matching preview, commit, and undo", () => {
    const engine = createDiagramEngine({ shapes: [
      { id: "ray", kind: "shape", shape: "line", x: 0, y: 20, width: 100, height: 0 },
      { id: "boundary", kind: "shape", shape: "line", x: 70, y: 0, width: 0, height: 40 },
    ] })
    const before = engine.serialize()
    const result = trimSelectionByStroke(before, { targetIds: ["ray"], stroke: [{ x: 30, y: 40 }, { x: 30, y: 0 }], tolerance: 0.01, extent: "beyond-boundary" })
    expect(result.targets[0]?.retained).toEqual([{ segments: [{ kind: "line", start: { x: 0, y: 20 }, end: { x: 70, y: 20 } }], closed: false }])
    expect(createDiagramEngine({ shapes: [result.targets[0]!.preview!] }).getGeometrySnapshot("ray")?.path).toEqual([{ x: 0, y: 20 }, { x: 70, y: 20 }])
    engine.dispatchBatch(result.updates)
    expect(engine.getGeometrySnapshot("ray")?.path).toEqual([{ x: 0, y: 20 }, { x: 70, y: 20 }])
    engine.dispatch({ type: "undo" })
    expect(engine.serialize()).toEqual(before)
    const closed = createDiagramEngine({ shapes: [{ id: "closed-ray", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 100, pathContours: [{ closed: true, segments: [
      { kind: "line", start: { x: 0, y: 0 }, end: { x: 100, y: 0 } },
      { kind: "line", start: { x: 100, y: 0 }, end: { x: 100, y: 100 } },
      { kind: "line", start: { x: 100, y: 100 }, end: { x: 0, y: 100 } },
      { kind: "line", start: { x: 0, y: 100 }, end: { x: 0, y: 0 } },
    ] }] }] })
    expect(trimSelectionByStroke(closed.serialize(), { targetIds: ["closed-ray"], stroke: [{ x: 50, y: -10 }, { x: 50, y: 10 }], tolerance: 0.01, boundaryIds: [], extent: "beyond-boundary" }).targets[0]?.finding?.code).toBe("unsupported-geometry")
  })

  it("trims only to the nearest eligible geometry boundary and uses identical preview and commit", () => {
    const engine = createDiagramEngine({ shapes: [
      { id: "target", kind: "shape", shape: "line", x: 0, y: 20, width: 100, height: 0, metadata: { color: "red", tag: 4 } },
      { id: "boundary", kind: "shape", shape: "line", x: 70, y: 0, width: 0, height: 40, metadata: { keep: true } },
    ] })
    const before = engine.serialize()
    const untouchedBoundary = engine.getScene().entities.shapesById.get("boundary")
    const result = trimSelectionByStroke(before, { targetIds: ["target"], stroke: [{ x: 30, y: 40 }, { x: 30, y: 0 }], tolerance: 0.01 })
    expect(result.findings).toEqual([])
    expect(result.targets[0]).toMatchObject({
      changed: true,
      sweepCrossings: [{ x: 30, y: 20 }],
      cutPoints: [{ x: 30, y: 20 }],
      boundaryIntersections: [{ point: { x: 70, y: 20 }, boundaryId: "boundary" }],
    })
    expect(result.targets[0]?.retained).toEqual([
      { segments: [{ kind: "line", start: { x: 0, y: 20 }, end: { x: 30, y: 20 } }], closed: false },
      { segments: [{ kind: "line", start: { x: 70, y: 20 }, end: { x: 100, y: 20 } }], closed: false },
    ])
    const batch = engine.dispatchBatch(result.updates)
    expect(batch).toMatchObject({ ok: true, changed: true, affectedIds: ["target"] })
    expect(engine.getGeometrySnapshot("target")?.pathContours).toEqual(createDiagramEngine({ shapes: [result.targets[0]!.preview!] }).getGeometrySnapshot("target")?.pathContours)
    expect(engine.getScene().entities.shapesById.get("boundary")).toBe(untouchedBoundary)
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    engine.dispatch({ type: "undo" })
    expect(engine.serialize()).toEqual(before)
    engine.dispatch({ type: "redo" })
    expect(engine.getGeometrySnapshot("target")?.pathContours).toEqual(createDiagramEngine({ shapes: [result.targets[0]!.preview!] }).getGeometrySnapshot("target")?.pathContours)
  })

  it("reports missing, ambiguous, and unsupported trim boundaries without modifying targets", () => {
    const base = createDiagramEngine({ shapes: [{ id: "line", kind: "shape", shape: "line", x: 0, y: 20, width: 100, height: 0 }] }).serialize()
    const stroke = [{ x: 30, y: 40 }, { x: 30, y: 0 }]
    expect(trimSelectionByStroke(base, { targetIds: ["line"], stroke, tolerance: 0.01 }).targets[0]).toMatchObject({ changed: false, finding: { code: "no-boundary" }, sweepCrossings: [{ x: 30, y: 20 }] })
    const ambiguous = { ...base, shapes: [...base.shapes, { id: "boundary-a", kind: "shape" as const, shape: "line", x: 70, y: 0, width: 0, height: 40 }, { id: "boundary-b", kind: "shape" as const, shape: "line", x: 70, y: 0, width: 0, height: 40 }] }
    expect(trimSelectionByStroke(ambiguous, { targetIds: ["line"], stroke, tolerance: 0.01 }).targets[0]).toMatchObject({ changed: false, finding: { code: "ambiguous-boundary" }, boundaryIntersections: [] })
    const unsupported = { ...base, shapes: [...base.shapes, { id: "ellipse", kind: "shape" as const, shape: "ellipse", x: 60, y: 0, width: 20, height: 40 }] }
    expect(trimSelectionByStroke(unsupported, { targetIds: ["line"], stroke, tolerance: 0.01, boundaryIds: ["ellipse"] }).targets[0]?.finding?.code).toBe("unsupported-boundary")
    const malformed = { ...base, shapes: [...base.shapes, { id: "bad-boundary", kind: "shape" as const, shape: "line", x: Number.NaN, y: 0, width: 0, height: 40 }] }
    expect(trimSelectionByStroke(malformed, { targetIds: ["line"], stroke, tolerance: 0.01, boundaryIds: ["bad-boundary"] }).targets[0]?.finding?.code).toBe("invalid-input")
    expect(trimSelectionByStroke(base, { targetIds: ["line"], stroke: [{ x: 1, y: 1 }, { x: 2, y: 2 }], tolerance: 0.01 }).targets[0]?.finding?.code).toBe("no-intersection")
  })

  it("uses exact line-arc intersections as trim boundaries in either orientation", () => {
    const lineTarget = createDiagramEngine({ shapes: [
      { id: "line-target", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 0 },
      { id: "arc-boundary", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 40, pathContours: [{ closed: false, segments: [{ kind: "arc", center: { x: 70, y: 0 }, radius: 20, startAngle: Math.PI / 2, sweepAngle: Math.PI }] }] },
    ] })
    const lineResult = trimSelectionByStroke(lineTarget.serialize(), { targetIds: ["line-target"], stroke: [{ x: 30, y: 10 }, { x: 30, y: -10 }], tolerance: 0.01 })
    expect(lineResult.targets[0]?.boundaryIntersections[0]?.point.x).toBeCloseTo(50)
    expect(lineResult.targets[0]?.retained.flatMap((contour) => contour.segments)).toHaveLength(2)

    const arcTarget = createDiagramEngine({ shapes: [
      { id: "arc-target", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 100, pathContours: [{ closed: false, segments: [{ kind: "arc", center: { x: 50, y: 50 }, radius: 40, startAngle: 0, sweepAngle: Math.PI }] }] },
      { id: "line-boundary", kind: "shape", shape: "line", x: 0, y: 60, width: 100, height: 0 },
    ] })
    const arcResult = trimSelectionByStroke(arcTarget.serialize(), { targetIds: ["arc-target"], stroke: [{ x: 80, y: 100 }, { x: 80, y: 0 }], tolerance: 0.01 })
    expect(arcResult.targets[0]?.boundaryIntersections[0]?.point.y).toBeCloseTo(60)
    expect(arcResult.targets[0]?.retained.flatMap((contour) => contour.segments).every((segment) => segment.kind === "arc")).toBe(true)
  })

  it("builds rounded connector paths and bridges only strict unconnected crossings on the upper edge", () => {
    const engine = createDiagramEngine({ edges: [
      { id: "horizontal", kind: "edge", source: { kind: "point", point: { x: 0, y: 50 } }, target: { kind: "point", point: { x: 100, y: 50 } }, points: [{ x: 25, y: 50 }, { x: 75, y: 50 }] },
      { id: "vertical", kind: "edge", source: { kind: "point", point: { x: 50, y: 0 } }, target: { kind: "point", point: { x: 50, y: 100 } }, points: [{ x: 50, y: 25 }, { x: 50, y: 75 }] },
      { id: "bend", kind: "edge", source: { kind: "point", point: { x: 120, y: 0 } }, target: { kind: "point", point: { x: 180, y: 60 } }, points: [{ x: 180, y: 0 }] },
    ] })
    const straight = engine.getConnectorRenderGeometry()
    expect(straight.find((edge) => edge.id === "vertical")?.commands.some((command) => command.kind === "cubicTo" || command.kind === "quadraticTo")).toBe(false)
    const rendered = engine.getConnectorRenderGeometry({ cornerRadius: 12, crossingBridge: { radius: 8 } })
    const vertical = rendered.find((edge) => edge.id === "vertical")!
    expect(vertical.bridges).toEqual([{ point: { x: 50, y: 50 }, overId: "vertical", underId: "horizontal", radius: 8 }])
    expect(vertical.commands.some((command) => command.kind === "cubicTo")).toBe(true)
    expect(rendered.find((edge) => edge.id === "bend")?.commands.some((command) => command.kind === "quadraticTo")).toBe(true)
    const clamped = engine.getConnectorRenderGeometry({ cornerRadius: 80 }).find((edge) => edge.id === "bend")!
    expect(clamped.commands).toContainEqual({ kind: "lineTo", point: { x: 150, y: 0 } })
    expect(clamped.commands).toContainEqual({ kind: "quadraticTo", control: { x: 180, y: 0 }, point: { x: 180, y: 30 } })
    expect(engine.getDiagnostics().undoDepth).toBe(0)

    engine.dispatch({ type: "bringToFront", ids: ["horizontal"] })
    const reordered = engine.getConnectorRenderGeometry({ crossingBridge: { radius: 8 } })
    expect(reordered.find((edge) => edge.id === "horizontal")?.bridges[0]).toMatchObject({ overId: "horizontal", underId: "vertical" })
    engine.dispatch({ type: "moveEdgeWaypoint", id: "horizontal", index: 0, point: { x: 25, y: 30 } })
    const moved = engine.getConnectorRenderGeometry({ crossingBridge: { radius: 8 } })
    expect(moved.find((edge) => edge.id === "horizontal")?.bridges[0]?.point).toEqual({ x: 50, y: 40 })

    const touching = createDiagramEngine({ edges: [
      { id: "a", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 10, y: 10 } } },
      { id: "b", kind: "edge", source: { kind: "point", point: { x: 10, y: 10 } }, target: { kind: "point", point: { x: 20, y: 0 } } },
      { id: "c", kind: "edge", source: { kind: "point", point: { x: 0, y: 20 } }, target: { kind: "point", point: { x: 20, y: 20 } } },
    ] })
    expect(touching.getConnectorRenderGeometry({ crossingBridge: { radius: 5 } }).flatMap((edge) => edge.bridges)).toEqual([])
    const overlap = createDiagramEngine({ edges: [
      { id: "overlap-a", kind: "edge", source: { kind: "point", point: { x: 0, y: 5 } }, target: { kind: "point", point: { x: 20, y: 5 } } },
      { id: "overlap-b", kind: "edge", source: { kind: "point", point: { x: 10, y: 5 } }, target: { kind: "point", point: { x: 30, y: 5 } } },
    ] })
    expect(overlap.getConnectorRenderGeometry({ crossingBridge: { radius: 5 } }).flatMap((edge) => edge.bridges)).toEqual([])
    const sharedPort = createDiagramEngine({
      nodes: [{ id: "host", kind: "node", x: 0, y: 0, width: 20, height: 20, portIds: ["shared"] }],
      ports: [{ id: "shared", kind: "port", nodeId: "host", x: 10, y: 10 }],
      edges: [
        { id: "port-a", kind: "edge", source: { kind: "port", portId: "shared" }, target: { kind: "point", point: { x: 100, y: 10 } } },
        { id: "port-b", kind: "edge", source: { kind: "port", portId: "shared" }, target: { kind: "point", point: { x: 10, y: 100 } } },
      ],
    })
    expect(sharedPort.getConnectorRenderGeometry({ crossingBridge: { radius: 5 } }).flatMap((edge) => edge.bridges)).toEqual([])
    expect(() => engine.getConnectorRenderGeometry({ cornerRadius: Number.NaN })).toThrow(RangeError)
  })

  it("draws an exact cubic Bézier contour with transient preview and one undoable commit", () => {
    const engine = createDiagramEngine({ viewport: { x: 0, y: 0, width: 300, height: 200, zoom: 1 } })
    const frames: Array<() => void> = []
    const pointer = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => frames.push(callback) })
    expect(pointer.beginBezierCreation("pen", { id: 1, point: { x: 10, y: 10 } })).toBe(true)
    pointer.pointerMove({ id: 1, point: { x: 20, y: 20 } })
    frames.shift()?.()
    expect(pointer.getSnapshot().bezierCreationPreview?.contour.segments).toHaveLength(1)
    pointer.pointerDown({ id: 1, point: { x: 40, y: 10 } })
    pointer.pointerMove({ id: 1, point: { x: 40, y: 30 } })
    frames.shift()?.()
    const preview = pointer.getSnapshot().bezierCreationPreview!
    expect(preview.contour.segments[0]).toMatchObject({ kind: "cubic", start: { x: 10, y: 10 }, control1: { x: 10, y: 10 }, control2: { x: 40, y: -10 }, end: { x: 40, y: 10 } })
    pointer.pointerUp({ id: 1, point: { x: 40, y: 30 } })
    expect(pointer.finishBezierCreation()).toBe(true)
    expect(engine.getGeometrySnapshot("pen")?.pathContours?.[0]?.segments[0]).toEqual(preview.contour.segments[0])
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.shapesById.has("pen")).toBe(false)
    engine.dispatch({ type: "redo" })
    expect(engine.getGeometrySnapshot("pen")?.pathContours?.[0]?.segments[0]).toEqual(preview.contour.segments[0])
  })

  it("cancels a cubic draft without changing document history and supports Shift tangent constraints", () => {
    const engine = createDiagramEngine()
    const pointer = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    pointer.beginBezierCreation("draft", { id: 1, point: { x: 0, y: 0 } })
    pointer.pointerDown({ id: 1, point: { x: 20, y: 20 } })
    pointer.pointerMove({ id: 1, point: { x: 24, y: 29 }, shiftKey: true })
    const preview = pointer.getSnapshot().bezierCreationPreview!
    expect(preview.activeAnchor?.outgoing?.x).toBe(20)
    expect(preview.activeAnchor?.outgoing?.y).toBeGreaterThan(29)
    expect(preview.activeAnchor?.incoming?.x).toBe(20)
    expect(preview.activeAnchor?.incoming?.y).toBeLessThan(11)
    pointer.cancel()
    expect(engine.serialize().shapes).toHaveLength(0)
    expect(engine.getDiagnostics().undoDepth).toBe(0)
    expect(engine.getDocumentRevision()).toBe(0)
  })

  it("uses each dragged anchor vector as the forward tangent and mirrors its opposite handle", () => {
    const engine = createDiagramEngine()
    const pointer = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    pointer.beginBezierCreation("forward-pen", { id: 9, point: { x: 0, y: 0 } })
    pointer.pointerDown({ id: 9, point: { x: 100, y: 0 } })
    pointer.pointerMove({ id: 9, point: { x: 100, y: 50 } })
    const preview = pointer.getSnapshot().bezierCreationPreview!
    const active = preview.activeAnchor!
    expect(active.outgoing).toEqual({ x: 100, y: 50 })
    expect(active.incoming).toEqual({ x: 100, y: -50 })
    expect(preview.contour.segments[0]).toMatchObject({ kind: "cubic", control2: { x: 100, y: -50 } })
    pointer.pointerUp({ id: 9, point: { x: 100, y: 50 } })
    pointer.pointerDown({ id: 9, point: { x: 200, y: 50 } })
    pointer.pointerMove({ id: 9, point: { x: 230, y: 50 } })
    const nextPreview = pointer.getSnapshot().bezierCreationPreview!
    expect(nextPreview.activeAnchor?.outgoing).toEqual({ x: 230, y: 50 })
    expect(nextPreview.activeAnchor?.incoming).toEqual({ x: 170, y: 50 })
    pointer.pointerUp({ id: 9, point: { x: 230, y: 50 } })
    pointer.finishBezierCreation()
    const committed = engine.getGeometrySnapshot("forward-pen")?.pathContours?.[0]?.segments
    expect(committed).toHaveLength(nextPreview.contour.segments.length)
    for (const [index, segment] of committed!.entries()) {
      const previewSegment = nextPreview.contour.segments[index]!
      expect(segment.kind).toBe(previewSegment.kind)
      expect(pathSegmentEndpoint(segment, "start").x).toBeCloseTo(pathSegmentEndpoint(previewSegment, "start").x)
      expect(pathSegmentEndpoint(segment, "start").y).toBeCloseTo(pathSegmentEndpoint(previewSegment, "start").y)
      expect(pathSegmentEndpoint(segment, "end").x).toBeCloseTo(pathSegmentEndpoint(previewSegment, "end").x)
      expect(pathSegmentEndpoint(segment, "end").y).toBeCloseTo(pathSegmentEndpoint(previewSegment, "end").y)
      if (segment.kind === "cubic") {
        expect(previewSegment.kind).toBe("cubic")
        if (previewSegment.kind === "cubic") {
          expect(segment.control1.x).toBeCloseTo(previewSegment.control1.x)
          expect(segment.control1.y).toBeCloseTo(previewSegment.control1.y)
          expect(segment.control2.x).toBeCloseTo(previewSegment.control2.x)
          expect(segment.control2.y).toBeCloseTo(previewSegment.control2.y)
        }
      }
    }
    expect(engine.getDiagnostics().undoDepth).toBe(1)
  })

  it("magnetically closes multipoint paths in screen pixels and leaves lines open", () => {
    const engine = createDiagramEngine({ viewport: { x: 0, y: 0, width: 300, height: 200, zoom: 2 } })
    const pointer = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    pointer.beginPathCreation("closed-path", { id: 4, point: { x: 0, y: 0 } }, { closeTolerancePx: 10 })
    pointer.addPathVertex({ x: 50, y: 0 })
    pointer.addPathVertex({ x: 50, y: 50 })
    pointer.pointerMove({ id: 4, point: { x: 4, y: 0 } })
    expect(pointer.getSnapshot().pathCreationPreview).toMatchObject({ current: { x: 0, y: 0 }, closing: true, closeTarget: { x: 0, y: 0 } })
    pointer.pointerMove({ id: 4, point: { x: 6, y: 0 } })
    expect(pointer.getSnapshot().pathCreationPreview?.closing).toBe(false)
    pointer.pointerDown({ id: 4, point: { x: 4, y: 0 } })
    pointer.pointerUp({ id: 4, point: { x: 4, y: 0 } })
    const contour = engine.getGeometrySnapshot("closed-path")?.pathContours?.[0]
    expect(contour?.closed).toBe(true)
    expect(contour && pathSegmentEndpoint(contour.segments.at(-1)!, "end")).toEqual(contour && pathSegmentEndpoint(contour.segments[0]!, "start"))
    expect(engine.getDiagnostics().undoDepth).toBe(1)

    pointer.beginPathCreation("open-line", { id: 5, point: { x: 0, y: 0 } }, "line")
    pointer.pointerMove({ id: 5, point: { x: 20, y: 0 } })
    expect(pointer.getSnapshot().pathCreationPreview?.closing).toBe(false)
    pointer.pointerDown({ id: 5, point: { x: 20, y: 0 } })
    pointer.pointerUp({ id: 5, point: { x: 20, y: 0 } })
    expect(engine.getGeometrySnapshot("open-line")?.path).toEqual([{ x: 0, y: 0 }, { x: 20, y: 0 }])
  })

  it("previews Bézier magnetic closure before pointer down and clears it outside tolerance", () => {
    const engine = createDiagramEngine({ viewport: { x: 0, y: 0, width: 300, height: 200, zoom: 2 } })
    const pointer = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    pointer.beginBezierCreation("preview-close", { id: 6, point: { x: 0, y: 0 } }, { closeTolerancePx: 10 })
    pointer.pointerDown({ id: 6, point: { x: 40, y: 0 } })
    pointer.pointerUp({ id: 6, point: { x: 40, y: 0 } })
    pointer.pointerMove({ id: 6, point: { x: 4, y: 0 } })
    expect(pointer.getSnapshot().bezierCreationPreview).toMatchObject({ closing: true, closeTarget: { x: 0, y: 0 }, contour: { closed: true } })
    pointer.pointerMove({ id: 6, point: { x: 6, y: 0 } })
    expect(pointer.getSnapshot().bezierCreationPreview?.closing).toBe(false)
    pointer.pointerDown({ id: 6, point: { x: 4, y: 0 } })
    pointer.pointerUp({ id: 6, point: { x: 4, y: 0 } })
    const contour = engine.getGeometrySnapshot("preview-close")?.pathContours?.[0]
    expect(contour?.closed).toBe(true)
    expect(contour && pathSegmentEndpoint(contour.segments.at(-1)!, "end")).toEqual(contour && pathSegmentEndpoint(contour.segments[0]!, "start"))
    expect(engine.getDiagnostics().undoDepth).toBe(1)
  })

  it("closes a pen contour at the first anchor and round-trips it", () => {
    const engine = createDiagramEngine()
    const pointer = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    pointer.beginBezierCreation("closed-bezier", { id: 7, point: { x: 0, y: 0 } }, { closeTolerancePx: 6 })
    pointer.pointerMove({ id: 7, point: { x: 20, y: 0 } })
    pointer.pointerDown({ id: 7, point: { x: 20, y: 0 } })
    pointer.pointerUp({ id: 7, point: { x: 20, y: 0 } })
    pointer.pointerDown({ id: 7, point: { x: 1, y: 1 } })
    pointer.pointerUp({ id: 7, point: { x: 1, y: 1 } })
    const contour = engine.getScene().entities.shapesById.get("closed-bezier")?.pathContours?.[0]
    expect(contour?.closed).toBe(true)
    expect(contour?.segments).toHaveLength(2)
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    const roundTrip = createDiagramEngine(deserializeScene(engine.serialize()))
    expect(roundTrip.getScene().entities.shapesById.get("closed-bezier")?.pathContours?.[0]).toEqual(contour)
  })

  it("stores a sharp-click segment as a line beside dragged native cubic segments", () => {
    const engine = createDiagramEngine()
    const pointer = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    pointer.beginBezierCreation("mixed-pen", { id: 8, point: { x: 0, y: 0 } })
    pointer.pointerDown({ id: 8, point: { x: 20, y: 0 } })
    pointer.pointerUp({ id: 8, point: { x: 20, y: 0 } })
    pointer.pointerDown({ id: 8, point: { x: 40, y: 0 } })
    pointer.pointerMove({ id: 8, point: { x: 40, y: 10 } })
    pointer.pointerUp({ id: 8, point: { x: 40, y: 10 } })
    pointer.finishBezierCreation()
    const contour = engine.getScene().entities.shapesById.get("mixed-pen")?.pathContours?.[0]
    expect(contour?.segments.map((segment) => segment.kind)).toEqual(["line", "cubic"])
    const restored = createDiagramEngine(deserializeScene(engine.serialize()))
    expect(restored.getScene().entities.shapesById.get("mixed-pen")?.pathContours?.[0]).toEqual(contour)
  })

  it("previews and commits cubic tangent edits as one undoable path update", () => {
    const original = { kind: "cubic" as const, start: { x: 0, y: 0 }, control1: { x: 10, y: 0 }, control2: { x: 20, y: 0 }, end: { x: 30, y: 0 } }
    const engine = createDiagramEngine({ shapes: [{ id: "curve-edit", kind: "shape", shape: "line", x: 0, y: 0, width: 30, height: 0, pathContours: [{ segments: [original], closed: false }] }] })
    const pointer = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { enabled: false } })
    expect(pointer.beginBezierHandle("curve-edit", 0, 0, "outgoing", { id: 2, point: { x: 10, y: 0 } })).toBe(true)
    pointer.pointerMove({ id: 2, point: { x: 12, y: 8 } })
    const previewGeometry = pointer.getPreviewGeometry("curve-edit")!
    expect(previewGeometry.pathContours?.[0]?.segments[0]).toMatchObject({ kind: "cubic", control1: { x: 12, y: 8 } })
    pointer.pointerUp({ id: 2, point: { x: 12, y: 8 } })
    expect(engine.getGeometrySnapshot("curve-edit")?.pathContours?.[0]?.segments[0]).toMatchObject({ kind: "cubic", control1: { x: 12, y: 8 } })
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.shapesById.get("curve-edit")?.pathContours?.[0]?.segments[0]).toEqual(original)
    engine.dispatch({ type: "redo" })
    expect(engine.getGeometrySnapshot("curve-edit")?.pathContours?.[0]?.segments[0]).toEqual(previewGeometry.pathContours?.[0]?.segments[0])
  })

  it("keeps transformed cubic handle preview identical to commit and undo", () => {
    const engine = createDiagramEngine({ shapes: [{ id: "rotated-curve", kind: "shape", shape: "line", x: 20, y: 30, width: 40, height: 20, rotation: 90, flipX: true, pathContours: [{ segments: [{ kind: "cubic", start: { x: 0, y: 10 }, control1: { x: 10, y: 0 }, control2: { x: 30, y: 20 }, end: { x: 40, y: 10 } }] }] }] })
    const before = engine.getGeometrySnapshot("rotated-curve")!.pathContours![0]!.segments[0]!
    if (before.kind !== "cubic") throw new Error("Expected a cubic path segment")
    const control = before.control1
    const pointer = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { enabled: false } })
    pointer.beginBezierHandle("rotated-curve", 0, 0, "outgoing", { id: 3, point: control })
    pointer.pointerMove({ id: 3, point: { x: control.x + 8, y: control.y + 5 } })
    const preview = pointer.getPreviewGeometry("rotated-curve")!
    pointer.pointerUp({ id: 3, point: { x: control.x + 8, y: control.y + 5 } })
    expect(engine.getGeometrySnapshot("rotated-curve")?.pathContours).toEqual(preview.pathContours)
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("rotated-curve")?.pathContours?.[0]?.segments[0]).toEqual(before)
  })

  it("updates render order and visible queries when pasting after order caches are read", () => {
    const engine = createDiagramEngine({ viewport: { x: 0, y: 0, width: 900, height: 600, zoom: 1 } })
    engine.serialize()
    engine.getRenderOrder()
    const clipboard = {
      nodes: [], edges: [], texts: [],
      shapes: [
        { id: "figure-test", kind: "shape" as const, x: 100, y: 100, width: 100, height: 80, shape: "rect" as const },
        { id: "figure-second", kind: "shape" as const, x: 250, y: 100, width: 80, height: 60, shape: "rect" as const },
      ],
      ports: [], selection: { ids: [], primaryId: null }, viewport: engine.serialize().viewport,
    }

    expect(engine.dispatch({ type: "pasteClipboard", clipboard, offset: { x: 0, y: 0 } }).changed).toBe(true)
    const pastedIds = engine.serialize().shapes.map((shape) => shape.id)
    expect(engine.getRenderOrder()).toEqual(pastedIds)
    expect(engine.queryVisible({ x: 90, y: 90, width: 250, height: 100 })).toEqual(pastedIds)

    engine.dispatch({ type: "undo" })
    expect(engine.getRenderOrder()).toEqual([])
    expect(engine.queryVisible({ x: 90, y: 90, width: 250, height: 100 })).toEqual([])
    engine.dispatch({ type: "redo" })
    expect(engine.getRenderOrder()).toEqual(pastedIds)
    expect(engine.queryVisible({ x: 90, y: 90, width: 250, height: 100 })).toEqual(pastedIds)
  })

  it("updates render order when one paste inserts multiple entity types", () => {
    const engine = createDiagramEngine()
    engine.getRenderOrder()
    const clipboard = {
      nodes: [{ id: "node", kind: "node" as const, x: 10, y: 10, width: 20, height: 20 }],
      edges: [], texts: [{ id: "text", kind: "text" as const, x: 40, y: 10, text: "hello" }],
      shapes: [{ id: "shape", kind: "shape" as const, shape: "rect" as const, x: 70, y: 10, width: 20, height: 20 }],
      ports: [], selection: { ids: [], primaryId: null }, viewport: { x: 0, y: 0, width: 200, height: 100, zoom: 1 },
    }
    engine.dispatch({ type: "pasteClipboard", clipboard, offset: { x: 0, y: 0 } })
    expect(engine.getRenderOrder()).toEqual(expect.arrayContaining(["node-copy-1", "text-copy-2", "shape-copy-3"]))
    expect(engine.getRenderOrder()).toHaveLength(3)
  })

  it("creates and round-trips a styled table through scene and document serialization", () => {
    const engine = createDiagramEngine()
    const table: DiagramTable = {
      id: "table-1", kind: "table" as const, x: 20, y: 30, width: 200, height: 100, rowCount: 2, columnCount: 2,
      cells: [[{ text: "Name", horizontalAlign: "center" as const }, { text: "Value" }], [{ text: "A" }, { text: "12", verticalAlign: "bottom" as const }]],
      rowHeights: [40, 60], columnWidths: [80, 120],
      style: { grid: { visible: true, stroke: { color: "#123456", width: 2, style: "dashed" as const } }, border: { visible: true, stroke: { color: "#654321", width: 3, style: "solid" as const }, radius: 12 }, cellPadding: 6 },
    }
    expect(engine.dispatch({ type: "createTable", table }).changed).toBe(true)
    const saved = engine.serialize()
    expect(saved.tables?.[0]).toMatchObject({ cells: table.cells, style: table.style, rowHeights: [40, 60], columnWidths: [80, 120] })
    expect(createDiagramEngine(deserializeScene(saved)).serialize().tables).toEqual(saved.tables)
    expect(createDiagramEngine(deserializeDiagramDocument(engine.serializeDocument())).serialize().tables).toEqual(saved.tables)
  })

  it("merges rectangular table cells with stable anchors, exact geometry, hit testing, and undo", () => {
    const engine = createDiagramEngine({ tables: [{ id: "merge", kind: "table", x: 10, y: 20, width: 90, height: 30, rowCount: 2, columnCount: 3, rowHeights: [10, 20], columnWidths: [20, 35, 35], cells: [[{ text: "Anchor" }, { text: "" }, { text: "C" }], [{ text: "" }, { text: "" }, { text: "F" }]] }] })
    const original = engine.getScene().entities.tablesById.get("merge")!
    const anchorId = original.cells![0]![0]!.id!
    const beforeRevision = engine.getDocumentRevision()
    const result = engine.dispatch({ type: "mergeTableCells", id: "merge", startRow: 0, endRow: 1, startColumn: 0, endColumn: 1 })
    expect(result.changed).toBe(true)
    const merged = engine.getScene().entities.tablesById.get("merge")!
    expect(merged.merges).toEqual([{ anchorCellId: anchorId, rowSpan: 2, columnSpan: 2 }])
    expect(engine.getDocumentRevision()).toBe(beforeRevision + 1)
    const layout = resolveDiagramTableLayout(merged)
    expect(layout.visibleCells).toHaveLength(3)
    expect(layout.cellBounds[1]![1]).toEqual({ x: 10, y: 20, width: 55, height: 30 })
    expect(layout.cellContentBounds[0]![0]).toEqual({ x: 18, y: 28, width: 39, height: 14 })
    expect(layout.gridBoundaries).toHaveLength(3)
    expect(getDiagramTableCellAt(merged, { x: 30, y: 25 })).toEqual({ row: 0, column: 0 })
    expect(engine.dispatch({ type: "unmergeTableCell", id: "merge", row: 1, column: 1 }).changed).toBe(true)
    expect(engine.getScene().entities.tablesById.get("merge")?.merges).toEqual([])
    expect(engine.getScene().entities.tablesById.get("merge")?.cells?.[0]?.[0]?.text).toBe("Anchor")
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("merge")).toEqual(original)
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.tablesById.get("merge")?.merges).toEqual([{ anchorCellId: anchorId, rowSpan: 2, columnSpan: 2 }])
  })

  it("rejects partial merged selections and content conflicts without mutation", () => {
    const engine = createDiagramEngine({ tables: [{ id: "merge-reject", kind: "table", x: 0, y: 0, width: 60, height: 20, rowCount: 2, columnCount: 3, cells: [[{ text: "A" }, { text: "" }, { text: "C" }], [{ text: "" }, { text: "" }, { text: "F" }]] }] })
    engine.dispatch({ type: "mergeTableCells", id: "merge-reject", startRow: 0, endRow: 1, startColumn: 0, endColumn: 1 })
    const before = engine.serialize()
    const partial = engine.dispatch({ type: "mergeTableCells", id: "merge-reject", startRow: 0, endRow: 1, startColumn: 1, endColumn: 2 })
    expect(partial).toMatchObject({ changed: false, reason: "invalid-table-range" })
    expect(engine.serialize()).toEqual(before)
    engine.dispatch({ type: "unmergeTableCell", id: "merge-reject", row: 0, column: 0 })
    engine.dispatch({ type: "updateTableCell", id: "merge-reject", row: 0, column: 1, cell: { text: "B" } })
    const conflict = engine.dispatch({ type: "mergeTableCells", id: "merge-reject", startRow: 0, endRow: 0, startColumn: 0, endColumn: 1 })
    expect(conflict).toMatchObject({ changed: false, reason: "merge-content-conflict", diagnostic: expect.stringContaining("non-anchor") })
    expect(engine.getScene().entities.tablesById.get("merge-reject")?.cells?.[0]?.[1]?.text).toBe("B")
  })

  it("updates merged spans across row and column insertion and anchor-track deletion", () => {
    const engine = createDiagramEngine({ tables: [{ id: "merge-structure", kind: "table", x: 0, y: 0, width: 90, height: 60, rowCount: 3, columnCount: 3, cells: [[{ text: "anchor" }, { text: "" }, { text: "" }], [{ text: "" }, { text: "" }, { text: "" }], [{ text: "" }, { text: "" }, { text: "" }]] }] })
    const anchorId = engine.getScene().entities.tablesById.get("merge-structure")!.cells![0]![0]!.id!
    engine.dispatch({ type: "mergeTableCells", id: "merge-structure", startRow: 0, endRow: 1, startColumn: 0, endColumn: 1 })
    engine.dispatch({ type: "insertTableRow", id: "merge-structure", index: 1 })
    expect(engine.getScene().entities.tablesById.get("merge-structure")?.merges?.[0]?.rowSpan).toBe(3)
    engine.dispatch({ type: "insertTableColumn", id: "merge-structure", index: 0 })
    let table = engine.getScene().entities.tablesById.get("merge-structure")!
    expect(table.merges?.[0]?.columnSpan).toBe(2)
    expect(table.cells?.[0]?.[1]?.id).toBe(anchorId)
    engine.dispatch({ type: "deleteTableRow", id: "merge-structure", index: 0 })
    table = engine.getScene().entities.tablesById.get("merge-structure")!
    expect(table.merges?.[0]?.rowSpan).toBe(2)
    expect(table.cells?.[0]?.[1]).toMatchObject({ id: anchorId, text: "anchor" })
    engine.dispatch({ type: "deleteTableColumn", id: "merge-structure", index: 1 })
    table = engine.getScene().entities.tablesById.get("merge-structure")!
    expect(table.merges?.[0]).toMatchObject({ anchorCellId: anchorId, rowSpan: 2, columnSpan: 1 })
    expect(table.cells?.[0]?.[1]?.text).toBe("anchor")
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("merge-structure")?.merges?.[0]).toMatchObject({ rowSpan: 2, columnSpan: 2 })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("merge-structure")?.merges?.[0]?.rowSpan).toBe(3)
    expect(resolveDiagramTableLayout(table).visibleCells.length).toBeGreaterThan(0)
  })

  it("preserves opaque cell and port metadata through edits, merge conflict checks, history, and copy", () => {
    const portMetadata = { binding: { key: "pin.signal" } }
    const engine = createDiagramEngine({ nodes: [{ id: "host", kind: "node", x: 0, y: 0, width: 20, height: 20 }], tables: [{ id: "meta-table", kind: "table", x: 30, y: 0, width: 60, height: 20, rowCount: 1, columnCount: 2, cells: [[{ text: "A", metadata: { binding: { key: "a" } } }, { text: "", metadata: { binding: { key: "b" } } }]] }] })
    engine.dispatch({ type: "createPort", port: { id: "meta-port", kind: "port", nodeId: "host", x: 20, y: 10, metadata: portMetadata } })
    portMetadata.binding.key = "mutated"
    expect(engine.getScene().entities.portsById.get("meta-port")?.metadata).toEqual({ binding: { key: "pin.signal" } })
    engine.dispatch({ type: "updateTableCell", id: "meta-table", row: 0, column: 0, cell: { text: "Edited" } })
    expect(engine.getScene().entities.tablesById.get("meta-table")?.cells?.[0]?.[0]?.metadata).toEqual({ binding: { key: "a" } })
    engine.dispatch({ type: "updateTableCell", id: "meta-table", row: 0, column: 0, cell: { metadata: { binding: { key: "a.updated" } } } })
    expect(engine.getScene().entities.tablesById.get("meta-table")?.cells?.[0]?.[0]?.metadata).toEqual({ binding: { key: "a.updated" } })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("meta-table")?.cells?.[0]?.[0]?.metadata).toEqual({ binding: { key: "a" } })
    const metadataRevision = engine.getDocumentRevision()
    expect(engine.dispatch({ type: "updateTableCell", id: "meta-table", row: 0, column: 0, cell: { metadata: { bad: () => "not-json" } } as never }).changed).toBe(false)
    expect(engine.getDocumentRevision()).toBe(metadataRevision)
    const conflict = engine.dispatch({ type: "mergeTableCells", id: "meta-table", startRow: 0, endRow: 0, startColumn: 0, endColumn: 1 })
    expect(conflict.reason).toBe("merge-content-conflict")
    engine.dispatch({ type: "updateTableCell", id: "meta-table", row: 0, column: 0, cell: { text: "" } })
    engine.dispatch({ type: "mergeTableCells", id: "meta-table", startRow: 0, endRow: 0, startColumn: 0, endColumn: 1, contentPolicy: "keep-anchor" })
    const saved = engine.serialize()
    expect(createDiagramEngine(deserializeScene(saved)).serialize()).toEqual(saved)
    engine.dispatch({ type: "setSelection", selection: { ids: ["meta-table"], primaryId: "meta-table" } })
    engine.duplicateSelection()
    const duplicate = [...engine.getScene().entities.tablesById.values()].find((table) => table.id !== "meta-table")!
    expect(duplicate.cells?.[0]?.[0]?.metadata).toEqual({ binding: { key: "a" } })
    expect(new Set(duplicate.cells?.flatMap((row) => row.map((cell) => cell.id))).size).toBe(2)
    expect(duplicate.merges?.map(({ rowSpan, columnSpan }) => ({ rowSpan, columnSpan }))).toEqual(engine.getScene().entities.tablesById.get("meta-table")?.merges?.map(({ rowSpan, columnSpan }) => ({ rowSpan, columnSpan })))
    expect(duplicate.merges?.[0]?.anchorCellId).toBe(duplicate.cells?.[0]?.[0]?.id)
    expect(duplicate.cells?.[0]?.[0]?.id).not.toBe(engine.getScene().entities.tablesById.get("meta-table")?.cells?.[0]?.[0]?.id)
    engine.dispatch({ type: "unmergeTableCell", id: "meta-table", row: 0, column: 0 })
    expect(engine.getScene().entities.tablesById.get("meta-table")?.cells?.[0]?.[1]?.metadata).toEqual({ binding: { key: "b" } })
  })

  it("keeps port metadata through host transforms and group transforms, history, and serialization", () => {
    const metadata = { binding: { key: "external.signal" }, tags: ["input"] }
    const engine = createDiagramEngine({ nodes: [{ id: "host", kind: "node", x: 10, y: 20, width: 20, height: 10 }, { id: "peer", kind: "node", x: 80, y: 20, width: 20, height: 10 }] })
    expect(engine.dispatch({ type: "createPort", port: { id: "metadata-port", kind: "port", nodeId: "host", x: 20, y: 5, metadata } }).changed).toBe(true)
    const original = engine.getScene().entities.portsById.get("metadata-port")!
    engine.dispatch({ type: "moveEntities", ids: ["host"], delta: { x: 5, y: 7 } })
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "host", rotation: 90 }] })
    engine.dispatch({ type: "flipEntities", ids: ["host"], axis: "horizontal" })
    expect(engine.getScene().entities.portsById.get("metadata-port")).toMatchObject({ id: original.id, metadata })
    engine.dispatch({ type: "groupEntities", id: "metadata-group", ids: ["host", "peer"] })
    engine.dispatch({ type: "moveEntities", ids: ["metadata-group"], delta: { x: 4, y: -3 } })
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "metadata-group", rotation: 27 }] })
    engine.dispatch({ type: "flipEntities", ids: ["metadata-group"], axis: "vertical" })
    expect(engine.getScene().entities.portsById.get("metadata-port")).toMatchObject({ id: original.id, metadata })
    const saved = engine.serialize()
    expect(createDiagramEngine(deserializeScene(saved)).getScene().entities.portsById.get("metadata-port")).toMatchObject({ id: original.id, metadata })
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.portsById.get("metadata-port")).toMatchObject({ id: original.id, metadata })
  })

  it("preserves cell metadata and identities across track edits and promotes merged anchor metadata", () => {
    const engine = createDiagramEngine({ tables: [{ id: "metadata-structure", kind: "table", x: 0, y: 0, width: 90, height: 60, rowCount: 3, columnCount: 3, cells: [[{ text: "anchor", metadata: { binding: { key: "anchor" } } }, { text: "", metadata: { binding: { key: "covered" } } }, { text: "", metadata: { binding: { key: "unaffected" } } }], [{ text: "", metadata: { binding: { key: "row-1" } } }, { text: "" }, { text: "" }], [{ text: "", metadata: { binding: { key: "row-2" } } }, { text: "" }, { text: "" }]] }] })
    const initial = engine.getScene().entities.tablesById.get("metadata-structure")!
    const unaffectedId = initial.cells![0]![2]!.id
    engine.dispatch({ type: "insertTableRow", id: initial.id, index: 1 })
    engine.dispatch({ type: "insertTableColumn", id: initial.id, index: 1 })
    let table = engine.getScene().entities.tablesById.get(initial.id)!
    expect(table.cells!.find((row) => row.some((cell) => cell.id === unaffectedId))!.find((cell) => cell.id === unaffectedId)!.metadata).toEqual({ binding: { key: "unaffected" } })
    const afterInsert = table
    engine.dispatch({ type: "undo" }); engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get(initial.id)).toEqual(initial)
    engine.dispatch({ type: "redo" }); engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.tablesById.get(initial.id)).toEqual(afterInsert)
    engine.dispatch({ type: "deleteTableRow", id: initial.id, index: 1 })
    engine.dispatch({ type: "deleteTableColumn", id: initial.id, index: 1 })
    table = engine.getScene().entities.tablesById.get(initial.id)!
    const restoredUnaffected = table.cells!.flat().find((cell) => cell.id === unaffectedId)!
    expect(restoredUnaffected.metadata).toEqual({ binding: { key: "unaffected" } })
    expect(createDiagramEngine(deserializeScene(engine.serialize())).getScene().entities.tablesById.get(initial.id)?.cells?.flat().find((cell) => cell.id === unaffectedId)?.metadata).toEqual({ binding: { key: "unaffected" } })

    const anchorId = table.cells![0]![0]!.id!
    engine.dispatch({ type: "mergeTableCells", id: initial.id, startRow: 0, endRow: 1, startColumn: 0, endColumn: 1, contentPolicy: "keep-anchor" })
    const merged = engine.getScene().entities.tablesById.get(initial.id)!
    const activeBefore = resolveDiagramTableLayout(merged).visibleCells.find((cell) => cell.anchorCellId === anchorId)!
    expect(activeBefore.metadata).toEqual({ binding: { key: "anchor" } })
    expect(activeBefore.coveredCellIds).toContain(merged.cells![0]![1]!.id)
    expect(resolveDiagramTableLayout(merged).visibleCells).toHaveLength(merged.rowCount * merged.columnCount - 3)
    engine.dispatch({ type: "deleteTableRow", id: initial.id, index: 0 })
    table = engine.getScene().entities.tablesById.get(initial.id)!
    const surviving = resolveDiagramTableLayout(table).visibleCells.find((cell) => cell.anchorCellId === anchorId)!
    expect(surviving.metadata).toEqual({ binding: { key: "anchor" } })
    const afterDelete = table
    expect(createDiagramEngine(deserializeScene(engine.serialize())).getScene().entities.tablesById.get(initial.id)).toEqual(table)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get(initial.id)).toEqual(merged)
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.tablesById.get(initial.id)).toEqual(afterDelete)
  })

  it("exposes only active merged-cell metadata and keeps covered metadata inactive until unmerge", () => {
    const engine = createDiagramEngine({ tables: [{ id: "visible-metadata", kind: "table", x: 0, y: 0, width: 60, height: 20, rowCount: 1, columnCount: 3, cells: [[{ text: "A", metadata: { binding: { key: "active" } } }, { text: "", metadata: { binding: { key: "covered-1" } } }, { text: "", metadata: { binding: { key: "covered-2" } } }]] }] })
    const tableId = "visible-metadata"
    const original = engine.getScene().entities.tablesById.get(tableId)!
    engine.dispatch({ type: "mergeTableCells", id: tableId, startRow: 0, endRow: 0, startColumn: 0, endColumn: 2, contentPolicy: "keep-anchor" })
    let table = engine.getScene().entities.tablesById.get(tableId)!
    let layout = resolveDiagramTableLayout(table)
    expect(layout.visibleCells).toEqual([expect.objectContaining({ anchorCellId: original.cells![0]![0]!.id, metadata: { binding: { key: "active" } }, coveredCellIds: [original.cells![0]![1]!.id, original.cells![0]![2]!.id] })])
    expect(layout.visibleCells.some((cell) => JSON.stringify(cell.metadata).includes("covered"))).toBe(false)
    const mergedState = table
    engine.dispatch({ type: "updateTableCell", id: tableId, row: 0, column: 0, cell: { metadata: { binding: { key: "active-updated" } } } })
    table = engine.getScene().entities.tablesById.get(tableId)!
    expect(table.cells![0]![1]!.metadata).toEqual({ binding: { key: "covered-1" } })
    expect(table.cells![0]![2]!.metadata).toEqual({ binding: { key: "covered-2" } })
    const duplicateEngine = createDiagramEngine({ tables: [table] })
    duplicateEngine.dispatch({ type: "setSelection", selection: { ids: [tableId], primaryId: tableId } })
    duplicateEngine.duplicateSelection()
    const duplicate = [...duplicateEngine.getScene().entities.tablesById.values()].find((entry) => entry.id !== tableId)!
    expect(duplicate.cells![0]!.map((cell) => cell.metadata)).toEqual(table.cells![0]!.map((cell) => cell.metadata))
    expect(duplicate.cells![0]!.map((cell) => cell.id)).not.toEqual(table.cells![0]!.map((cell) => cell.id))
    expect(duplicate.merges![0]!.anchorCellId).toBe(duplicate.cells![0]![0]!.id)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get(tableId)).toEqual(mergedState)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get(tableId)).toEqual(original)
    engine.dispatch({ type: "redo" })
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.tablesById.get(tableId)).toEqual(table)
    engine.dispatch({ type: "unmergeTableCell", id: tableId, row: 0, column: 2 })
    layout = resolveDiagramTableLayout(engine.getScene().entities.tablesById.get(tableId)!)
    expect(layout.visibleCells.map((cell) => bindingKey(cell.metadata))).toEqual(["active-updated", "covered-1", "covered-2"])
  })

  it("resolves fractional table tracks and non-negative padded content bounds", () => {
    const layout = resolveDiagramTableLayout({ id: "layout", kind: "table", x: 10, y: 20, width: 100, height: 40, rowCount: 2, columnCount: 2, columnWidths: [12.5, 87.5], rowHeights: [7.5, 32.5], style: { grid: { visible: true, stroke: { color: "#000", width: 1, style: "solid" } }, border: { visible: true, stroke: { color: "#000", width: 1, style: "solid" }, radius: 0 }, cellPadding: 8 } })
    expect(layout.bounds).toEqual({ x: 10, y: 20, width: 100, height: 40 })
    expect(layout.cellBounds[1]![1]).toEqual({ x: 22.5, y: 27.5, width: 87.5, height: 32.5 })
    expect(layout.cellContentBounds[0]![0]).toEqual({ x: 16.25, y: 23.75, width: 0, height: 0 })
    expect(layout.cellContentBounds[1]![1]).toEqual({ x: 30.5, y: 35.5, width: 71.5, height: 16.5 })
  })

  it("resolves inherited and per-cell appearance, asymmetric padding, borders, and deterministic text overflow", () => {
    const cellAppearance = {
      background: "#ffeeaa",
      padding: { top: 1, right: 2, bottom: 3, left: 4 },
      overflow: "wrap" as const,
      text: { fontWeight: 700 },
      borders: { right: { visible: true, stroke: { color: "#ff0000", width: 2, style: "dashed" as const } } },
    }
    const engine = createDiagramEngine({ tables: [{
      id: "appearance", kind: "table", x: 0, y: 0, width: 50, height: 60, rowCount: 2, columnCount: 2,
      columnWidths: [25, 25], rowHeights: [30, 30],
      style: {
        grid: { visible: true, stroke: { color: "#777777", width: 1, style: "solid" } },
        border: { visible: true, stroke: { color: "#222222", width: 1, style: "solid" }, radius: 0 },
        cellPadding: 4, background: "#ffffff", text: { fontSize: 10, color: "#123456" }, overflow: "clip",
      },
      cells: [
        [
          { text: "AB CD", style: cellAppearance },
          { text: "B", style: { borders: { left: { visible: false } } } },
        ],
        [
          { text: "C" },
          { text: "D", style: { borders: { left: { visible: true, stroke: { color: "#00aa00", width: 3 } } } } },
        ],
      ],
    }] })
    const table = engine.getScene().entities.tablesById.get("appearance")!
    const layout = resolveDiagramTableLayout(table)
    const topLeft = layout.visibleCells[0]!
    expect(topLeft.contentBounds).toEqual({ x: 4, y: 1, width: 19, height: 26 })
    expect(topLeft.style).toMatchObject({ background: "#ffeeaa", padding: { top: 1, right: 2, bottom: 3, left: 4 }, text: { fontSize: 10, fontWeight: 700, color: "#123456" }, overflow: "wrap" })
    expect(topLeft.lines).toEqual(["AB", "CD"])
    expect(topLeft.overflowed).toBe(false)
    const vertical = layout.gridBoundaries.filter((line) => line.axis === "vertical")
    expect(vertical[0]?.border).toMatchObject({ visible: true, color: "#ff0000", width: 2, style: "dashed", ownerCellId: table.cells![0]![0]!.id })
    expect(vertical[1]?.border).toMatchObject({ visible: true, color: "#00aa00", width: 3, ownerCellId: table.cells![1]![1]!.id })
    const clipEngine = createDiagramEngine({ tables: [{ ...table, id: "clipped", style: { ...table.style!, cellPadding: 0 }, rowCount: 1, columnCount: 1, width: 10, height: 10, cells: [[{ text: "A very long line", style: { overflow: "clip", text: { fontSize: 12 } } }]], rowHeights: [10], columnWidths: [10], merges: [] }] })
    expect(resolveDiagramTableLayout(clipEngine.getScene().entities.tablesById.get("clipped")!).visibleCells[0]?.overflowed).toBe(true)
  })

  it("applies range styles once and supports fixed, flexible, and exact proportional table sizing", () => {
    const engine = createDiagramEngine({ tables: [{ id: "size-style", kind: "table", x: 0, y: 0, width: 150, height: 40, rowCount: 1, columnCount: 3, columnWidths: [40, 60, 50], cells: [[{ text: "A" }, { text: "B" }, { text: "C" }]] }] })
    const history = engine.getDiagnostics().undoDepth
    expect(engine.dispatch({ type: "updateTableCellRange", id: "size-style", startRow: 0, endRow: 0, startColumn: 0, endColumn: 1, cell: { style: { background: "#eeeeee", padding: { left: 2 } } } })).toMatchObject({ changed: true })
    expect(engine.getDiagnostics().undoDepth).toBe(history + 1)
    expect(engine.getScene().entities.tablesById.get("size-style")?.cells?.[0]?.slice(0, 2).map((cell) => cell.style?.background)).toEqual(["#eeeeee", "#eeeeee"])
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("size-style")?.cells?.[0]?.[0]?.style).toBeUndefined()
    engine.dispatch({ type: "resizeTableColumn", id: "size-style", index: 1, width: 80, policy: "fixed" })
    expect(engine.getScene().entities.tablesById.get("size-style")).toMatchObject({ width: 150, columnWidths: [40, 80, 30] })
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "resizeTableColumn", id: "size-style", index: 1, width: 80 })
    expect(engine.getScene().entities.tablesById.get("size-style")).toMatchObject({ width: 170, columnWidths: [40, 80, 50] })
    engine.dispatch({ type: "setTableSize", id: "size-style", width: 100, height: 20 })
    const resized = engine.getScene().entities.tablesById.get("size-style")!
    expect(resized.width).toBe(100)
    expect(resized.columnWidths!.reduce((sum, value) => sum + value, 0)).toBe(100)
    expect(resized.columnWidths![0]).toBeCloseTo(100 * 40 / 170, 10)
    expect(resized.columnWidths![1]).toBeCloseTo(100 * 80 / 170, 10)
    expect(resized.columnWidths![2]).toBeCloseTo(100 * 50 / 170, 10)
    expect(resized.rowHeights).toEqual([20])
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("size-style")?.width).toBe(170)
  })

  it("caches immutable local Table layouts, binary-searches hit tests, and refreshes measured text by provider revision", () => {
    const engine = createDiagramEngine({ tables: [{ id: "layout-cache", kind: "table", x: 10, y: 20, width: 100, height: 40, rowCount: 2, columnCount: 2, columnWidths: [30, 70], rowHeights: [10, 30], cells: [[{ text: "abcdef", verticalAlign: "top", style: { padding: { top: 0, right: 0, bottom: 0, left: 0 }, overflow: "wrap" } }, { text: "wide" }], [{ text: "x" }, { text: "y" }]] }], groups: [{ id: "layout-parent", kind: "group", x: 0, y: 0, childIds: ["layout-cache"] }] })
    const first = engine.getTableLayout("layout-cache")!
    expect(engine.getTableLayout("layout-cache")).toBe(first)
    expect(engine.getTableLayoutReadCount()).toBe(1)
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "layout-parent", rotation: 25 }] })
    engine.dispatch({ type: "flipEntities", ids: ["layout-parent"], axis: "horizontal" })
    engine.dispatch({ type: "moveEntities", ids: ["layout-parent"], delta: { x: 7.5, y: -3.25 } })
    engine.dispatch({ type: "setSelection", selection: { ids: ["layout-cache"], primaryId: "layout-cache" } })
    expect(engine.getTableLayout("layout-cache")).toBe(first)
    expect(engine.getTableLayoutReadCount()).toBe(1)
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "layout-cache", rotation: 37 }] })
    expect(engine.getTableLayout("layout-cache")).toBe(first)
    expect(engine.getTableLayoutReadCount()).toBe(1)
    expect(Object.isFrozen(first)).toBe(true)
    expect(Object.isFrozen(first.cellAnchors[0])).toBe(true)
    const sharedEdgePoint = engine.localToWorld("layout-cache", { x: 40, y: 25 })!
    expect(engine.getTableCellAt("layout-cache", sharedEdgePoint)).toEqual({ row: 0, column: 1 })
    expect(engine.getTableLayoutReadCount()).toBe(1)

    let revision = 1
    let charWidth = 6
    const provider = {
      get revision() { return revision },
      measureText(text: string) { return { width: Array.from(text).length * charWidth, lineHeight: 20, ascent: 15, descent: 5 } },
    }
    const measured = engine.getTableLayout("layout-cache", provider)!
    expect(measured.visibleCells[0]?.lines).toEqual(["abcde", "f"])
    expect(measured.visibleCells[0]?.linePositions[0]?.y).toBe(35)
    expect(engine.getTableLayout("layout-cache", provider)).toBe(measured)
    charWidth = 4
    revision += 1
    const refreshed = engine.getTableLayout("layout-cache", provider)!
    expect(refreshed).not.toBe(measured)
    expect(refreshed.visibleCells[0]?.lines).toEqual(["abcdef"])

    engine.dispatch({ type: "updateTableCell", id: "layout-cache", row: 0, column: 0, cell: { text: "changed" } })
    const afterEdit = engine.getTableLayout("layout-cache", provider)!
    expect(afterEdit).not.toBe(refreshed)
    engine.dispatch({ type: "undo" })
    const afterUndo = engine.getTableLayout("layout-cache", provider)!
    expect(afterUndo).not.toBe(refreshed)
    expect(afterUndo.visibleCells[0]?.lines).toEqual(refreshed.visibleCells[0]?.lines)
    expect(engine.getTableLayoutReadCount()).toBe(5)
  })

  it("invalidates local layout for cell metadata, appearance, topology, tracks, and structural edits", () => {
    const engine = createDiagramEngine({ tables: [{ id: "layout-invalidation", kind: "table", x: 0, y: 0, width: 80, height: 40, rowCount: 2, columnCount: 2, columnWidths: [30, 50], rowHeights: [15, 25] }] })
    let layout = engine.getTableLayout("layout-invalidation")!
    engine.dispatch({ type: "updateTableCell", id: "layout-invalidation", row: 0, column: 0, cell: { metadata: { binding: { key: "drawing.number" } } } })
    const metadataLayout = engine.getTableLayout("layout-invalidation")!
    expect(metadataLayout).not.toBe(layout)
    expect(metadataLayout.visibleCells[0]?.metadata).toEqual({ binding: { key: "drawing.number" } })
    layout = metadataLayout
    engine.dispatch({ type: "updateTableCell", id: "layout-invalidation", row: 0, column: 0, cell: { style: { background: "#ffeedd", padding: { left: 2 } } } })
    const styleLayout = engine.getTableLayout("layout-invalidation")!
    expect(styleLayout).not.toBe(layout)
    expect(styleLayout.visibleCells[0]?.style.background).toBe("#ffeedd")
    layout = styleLayout
    engine.dispatch({ type: "mergeTableCells", id: "layout-invalidation", startRow: 0, endRow: 1, startColumn: 0, endColumn: 1 })
    const mergeLayout = engine.getTableLayout("layout-invalidation")!
    expect(mergeLayout).not.toBe(layout)
    expect(mergeLayout.visibleCells).toHaveLength(1)
    layout = mergeLayout
    engine.dispatch({ type: "resizeTableColumn", id: "layout-invalidation", index: 0, width: 35 })
    const resizedLayout = engine.getTableLayout("layout-invalidation")!
    expect(resizedLayout).not.toBe(layout)
    expect(resizedLayout.visibleCells[0]?.bounds.width).toBe(85)
    layout = resizedLayout
    engine.dispatch({ type: "unmergeTableCell", id: "layout-invalidation", row: 0, column: 0 })
    expect(engine.getTableLayout("layout-invalidation")!).not.toBe(layout)
    engine.dispatch({ type: "insertTableRow", id: "layout-invalidation", index: 1 })
    expect(engine.getTableLayout("layout-invalidation")!.rowBounds).toHaveLength(3)
    engine.dispatch({ type: "deleteTableRow", id: "layout-invalidation", index: 1 })
    expect(engine.getTableLayout("layout-invalidation")!.rowBounds).toHaveLength(2)
  })

  it("uses provider metrics for glyph widths, weight, Unicode, line breaks, alignment and empty overflow", () => {
    const table: DiagramTable = {
      id: "measured-lines", kind: "table", x: 0, y: 0, width: 80, height: 40, rowCount: 1, columnCount: 4,
      columnWidths: [20, 20, 20, 20], rowHeights: [40], style: {
        grid: { visible: true, stroke: { color: "#000000", width: 1, style: "solid" } },
        border: { visible: true, stroke: { color: "#000000", width: 1, style: "solid" }, radius: 0 },
        cellPadding: 0, overflow: "wrap" as const, text: { fontSize: 10 },
      },
      cells: [[
        { text: "iiiii" },
        { text: "WWWW" },
        { text: "漢字", style: { text: { fontWeight: 700 } } },
        { text: "i\ni", horizontalAlign: "right" as const, verticalAlign: "bottom" as const },
      ]],
    }
    const provider = {
      revision: 1,
      measureText(text: string, style: { fontSize?: number; fontWeight?: string | number }) {
        const size = style.fontSize ?? 10
        const width = Array.from(text).reduce((sum, glyph) => sum + (glyph === "i" ? 2 : glyph === "W" ? style.fontWeight === 700 ? 10 : 8 : 12) * size / 10, 0)
        return { width, lineHeight: size * 1.5, ascent: size, descent: size * .5 }
      },
    }
    const layout = resolveDiagramTableLayout(table, { textMeasurementProvider: provider })
    expect(layout.visibleCells.map((cell) => cell.lines)).toEqual([["iiiii"], ["WW", "WW"], ["漢", "字"], ["i", "i"]])
    expect(layout.visibleCells[3]?.textAnchor).toBe("end")
    expect(layout.visibleCells[3]?.linePositions).toEqual([{ x: 80, y: 20 }, { x: 80, y: 35 }])
    const merged = resolveDiagramTableLayout({
      ...table,
      cells: [[{ id: "merged-anchor", text: "WW", horizontalAlign: "right" as const, verticalAlign: "bottom" as const }, ...table.cells![0]!.slice(1)]],
      merges: [{ anchorCellId: "merged-anchor", rowSpan: 1, columnSpan: 2 }],
    }, { textMeasurementProvider: provider }).visibleCells[0]
    expect(merged?.bounds.width).toBe(40)
    expect(merged?.textAnchor).toBe("end")
    expect(merged?.linePositions).toEqual([{ x: 40, y: 35 }])
    expect(resolveDiagramTableLayout({ ...table, cells: [[{ text: "", verticalAlign: "middle" }, ...table.cells![0]!.slice(1)]] }, { textMeasurementProvider: provider }).visibleCells[0]?.overflowed).toBe(false)
  })

  it("applies Table border presets atomically and resolves merged outer borders without covered edges", () => {
    const engine = createDiagramEngine({ tables: [{ id: "border-presets", kind: "table", x: 0, y: 0, width: 100, height: 60, rowCount: 2, columnCount: 2, columnWidths: [40, 60], rowHeights: [25, 35] }] })
    const initialHistory = engine.getDiagnostics().undoDepth
    expect(engine.dispatch({ type: "setTableCellBorders", id: "border-presets", startRow: 0, endRow: 1, startColumn: 0, endColumn: 1, preset: "outside", border: { visible: true, stroke: { color: "#f00", width: 2 } } }).changed).toBe(true)
    const table = engine.getScene().entities.tablesById.get("border-presets")!
    expect(new Set(table.cells?.flat().map((cell) => cell.id)).size).toBe(4)
    expect(engine.getDiagnostics().undoDepth).toBe(initialHistory + 1)
    expect(table.cells?.[0]?.[0]?.style?.borders).toMatchObject({ top: { visible: true }, left: { visible: true } })
    expect(table.cells?.[0]?.[1]?.style?.borders).toMatchObject({ top: { visible: true }, right: { visible: true } })
    expect(table.cells?.[1]?.[0]?.style?.borders).toMatchObject({ bottom: { visible: true }, left: { visible: true } })
    expect(table.cells?.[1]?.[1]?.style?.borders).toMatchObject({ bottom: { visible: true }, right: { visible: true } })
    expect(resolveDiagramTableLayout(table).gridBoundaries).toHaveLength(12)
    engine.dispatch({ type: "mergeTableCells", id: "border-presets", startRow: 0, endRow: 0, startColumn: 0, endColumn: 1 })
    const mergedLayout = resolveDiagramTableLayout(engine.getScene().entities.tablesById.get("border-presets")!)
    expect(mergedLayout.gridBoundaries.filter((segment) => segment.axis === "horizontal" && segment.start.y === 0)).toHaveLength(1)
    engine.dispatch({ type: "setTableCellBorders", id: "border-presets", startRow: 0, endRow: 1, startColumn: 0, endColumn: 1, preset: "none" })
    expect(engine.getScene().entities.tablesById.get("border-presets")?.cells?.[0]?.[0]?.style?.borders?.top).toEqual({ visible: false })
    engine.dispatch({ type: "setTableCellBorders", id: "border-presets", startRow: 0, endRow: 1, startColumn: 0, endColumn: 1, preset: "reset" })
    expect(engine.getScene().entities.tablesById.get("border-presets")?.cells?.[0]?.[0]?.style?.borders?.top).toBeUndefined()
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("border-presets")?.cells?.[0]?.[0]?.style?.borders?.top).toEqual({ visible: false })
    engine.dispatch({ type: "setTableCellBorders", id: "border-presets", startRow: 0, endRow: 1, startColumn: 0, endColumn: 1, preset: "top" })
    const topOnly = engine.getScene().entities.tablesById.get("border-presets")!
    expect(topOnly.cells?.[0]?.[0]?.style?.borders?.top?.visible).toBe(true)
    expect(topOnly.cells?.[1]?.[0]?.style?.borders?.top).toEqual({ visible: false })
  })

  it("applies every range border preset to the intended logical edges", () => {
    const engine = createDiagramEngine({ tables: [{ id: "border-matrix", kind: "table", x: 0, y: 0, width: 80, height: 40, rowCount: 2, columnCount: 2, columnWidths: [40, 40], rowHeights: [20, 20] }] })
    const apply = (preset: "all" | "inside" | "top" | "right" | "bottom" | "left" | "reset") => engine.dispatch({ type: "setTableCellBorders", id: "border-matrix", startRow: 0, endRow: 1, startColumn: 0, endColumn: 1, preset })
    apply("inside")
    let cells = engine.getScene().entities.tablesById.get("border-matrix")!.cells!
    expect(cells[0]![0]!.style?.borders).toMatchObject({ right: { visible: true }, bottom: { visible: true } })
    expect(cells[1]![1]!.style?.borders).toMatchObject({ left: { visible: true }, top: { visible: true } })
    apply("reset")
    for (const [preset, row, column, side, excludedRow, excludedColumn] of [
      ["top", 0, 0, "top", 1, 0], ["right", 0, 1, "right", 0, 0], ["bottom", 1, 0, "bottom", 0, 0], ["left", 0, 0, "left", 0, 1],
    ] as const) {
      apply(preset)
      cells = engine.getScene().entities.tablesById.get("border-matrix")!.cells!
      expect(cells[row]![column]!.style?.borders?.[side]).toEqual({ visible: true })
      expect(cells[excludedRow]![excludedColumn]!.style?.borders?.[side]).toBeUndefined()
      apply("reset")
    }
    apply("all")
    cells = engine.getScene().entities.tablesById.get("border-matrix")!.cells!
    for (const cell of cells.flat()) expect(cell.style?.borders).toMatchObject({ top: { visible: true }, right: { visible: true }, bottom: { visible: true }, left: { visible: true } })
  })

  it("updates rectangular corner radius with validation, one history entry, and legacy-safe serialization", () => {
    const engine = createDiagramEngine({ shapes: [{ id: "plain", kind: "shape", shape: "rect", x: 0, y: 0, width: 40, height: 20 }, { id: "ellipse", kind: "shape", shape: "ellipse", x: 50, y: 0, width: 20, height: 20 }] })
    expect(engine.serialize().shapes?.[0]).not.toHaveProperty("cornerRadius")
    expect(engine.getGeometrySnapshot("plain")?.cornerRadius).toBe(0)
    const revision = engine.getDocumentRevision()
    const undoDepth = engine.getDiagnostics().undoDepth
    expect(engine.dispatch({ type: "updateShape", id: "plain", cornerRadius: 10 }).changed).toBe(true)
    expect(engine.getDocumentRevision()).toBe(revision + 1)
    expect(engine.getDiagnostics().undoDepth).toBe(undoDepth + 1)
    expect(engine.getGeometrySnapshot("plain")?.cornerRadius).toBe(10)
    expect(engine.dispatch({ type: "updateShape", id: "plain", cornerRadius: 10 }).changed).toBe(false)
    expect(engine.dispatch({ type: "updateShape", id: "plain", cornerRadius: 11 }).changed).toBe(false)
    expect(engine.dispatch({ type: "updateShape", id: "plain", cornerRadius: -1 }).changed).toBe(false)
    expect(engine.dispatch({ type: "updateShape", id: "plain", cornerRadius: Number.POSITIVE_INFINITY }).changed).toBe(false)
    expect(engine.dispatch({ type: "updateShape", id: "ellipse", cornerRadius: 1 }).changed).toBe(false)
    expect(() => createDiagramEngine({ shapes: [{ id: "invalid", kind: "shape", shape: "rect", x: 0, y: 0, width: 20, height: 10, cornerRadius: 6 }] })).toThrow(TypeError)
    expect(() => createDiagramEngine({ shapes: [{ id: "invalid-infinite", kind: "shape", shape: "rect", x: 0, y: 0, width: 20, height: 10, cornerRadius: Number.NaN }] })).toThrow(TypeError)
    expect(() => createDiagramEngine({ shapes: [{ id: "invalid-line", kind: "shape", shape: "line", x: 0, y: 0, width: 20, height: 10, cornerRadius: 1 }] })).toThrow(TypeError)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.shapesById.get("plain")).not.toHaveProperty("cornerRadius")
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.shapesById.get("plain")?.cornerRadius).toBe(10)
    const serialized = engine.serialize()
    expect(createDiagramEngine(deserializeScene(serialized)).serialize()).toEqual(serialized)
    engine.dispatch({ type: "setSelection", selection: { ids: ["plain"], primaryId: "plain" } })
    engine.duplicateSelection()
    expect([...engine.getScene().entities.shapesById.values()].find((shape) => !["plain", "ellipse"].includes(shape.id))?.cornerRadius).toBe(10)
    expect(engine.dispatch({ type: "resizeEntities", entries: [{ id: "plain", width: 10, height: 10 }] }).changed).toBe(false)
    const frames: Array<() => void> = []
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => frames.push(callback) })
    expect(interaction.beginResizeHandle("plain", "se", { id: 41, point: { x: 40, y: 20 } })).toBe(true)
    interaction.pointerMove({ id: 41, point: { x: 5, y: 5 } })
    frames.shift()?.()
    expect(interaction.getSnapshot().resizePreview).toMatchObject({ width: 20, height: 20 })
    interaction.pointerUp({ id: 41, point: { x: 5, y: 5 } })
    expect(engine.getScene().entities.shapesById.get("plain")).toMatchObject({ width: 20, height: 20, cornerRadius: 10 })
  })

  it("keeps optional table headers independent of data rows through editing, geometry, transforms, resize, and clipboard", () => {
    const engine = createDiagramEngine({ tables: [{ id: "table", kind: "table", x: 20, y: 40, width: 100, height: 40, rowCount: 1, columnCount: 1, cells: [[{ text: "cell" }]] }] })
    const legacy = engine.serialize()
    const revision = engine.getDocumentRevision()
    expect(legacy.tables?.[0]).not.toHaveProperty("header")
    expect(engine.getGeometrySnapshot("table")?.bounds).toEqual({ x: 20, y: 40, width: 100, height: 40 })
    expect(engine.dispatch({ type: "updateTableHeader", id: "table", header: { text: "Panel", height: 20, horizontalAlign: "center", verticalAlign: "top" } }).changed).toBe(true)
    expect(engine.getDocumentRevision()).toBe(revision + 1)
    expect(engine.dispatch({ type: "updateTableHeader", id: "table", header: { text: "Updated panel", height: 24, horizontalAlign: "right", verticalAlign: "bottom" } }).changed).toBe(true)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("table")?.header).toEqual({ text: "Panel", height: 20, horizontalAlign: "center", verticalAlign: "top" })
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.tablesById.get("table")?.header).toEqual({ text: "Updated panel", height: 24, horizontalAlign: "right", verticalAlign: "bottom" })
    const headerRoundTrip = createDiagramEngine(deserializeScene(engine.serialize()))
    expect(headerRoundTrip.getScene().entities.tablesById.get("table")?.header).toEqual(engine.getScene().entities.tablesById.get("table")?.header)
    engine.dispatch({ type: "undo" })
    let table = engine.getScene().entities.tablesById.get("table")!
    expect(table.rowCount).toBe(1)
    expect(table.cells?.[0]?.[0]?.text).toBe("cell")
    expect(engine.getGeometrySnapshot("table")?.bounds).toEqual({ x: 20, y: 20, width: 100, height: 60 })
    expect(engine.hitTest({ x: 30, y: 25 })?.id).toBe("table")
    expect(getDiagramTableCellAt(table, { x: 30, y: 25 })).toBeNull()
    engine.dispatch({ type: "insertTableRow", id: "table", index: 1 })
    engine.dispatch({ type: "insertTableColumn", id: "table", index: 1 })
    expect(engine.getScene().entities.tablesById.get("table")?.header?.text).toBe("Panel")
    engine.dispatch({ type: "deleteTableRow", id: "table", index: 1 })
    engine.dispatch({ type: "deleteTableColumn", id: "table", index: 1 })
    expect(engine.getScene().entities.tablesById.get("table")).toMatchObject({ rowCount: 1, columnCount: 1, cells: [[{ text: "cell" }]], header: { text: "Panel" } })
    engine.dispatch({ type: "resizeEntities", entries: [{ id: "table", x: 10, y: 10, width: 200, height: 120 }] })
    table = engine.getScene().entities.tablesById.get("table")!
    expect(table).toMatchObject({ x: 10, y: 50, width: 200, height: 80, header: { text: "Panel", height: 40 } })
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "table", rotation: 90 }] })
    engine.dispatch({ type: "flipEntities", ids: ["table"], axis: "vertical" })
    expect(engine.getScene().entities.tablesById.get("table")?.header).toMatchObject({ text: "Panel", height: 40 })
    expect(createDiagramEngine(deserializeDiagramDocument(engine.serializeDocument())).serialize().tables).toEqual(engine.serialize().tables)
    engine.dispatch({ type: "setSelection", selection: { ids: ["table"], primaryId: "table" } })
    const clipboard = engine.exportSelection()
    engine.importClipboard(clipboard)
    expect([...engine.getScene().entities.tablesById.values()].find((item) => item.id !== "table")?.header?.text).toBe("Panel")
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "setSelection", selection: { ids: ["table"], primaryId: "table" } })
    engine.duplicateSelection()
    const duplicateId = [...engine.getScene().entities.tablesById.keys()].find((id) => id !== "table")!
    expect(engine.getScene().entities.tablesById.get(duplicateId)?.header?.text).toBe("Panel")
    engine.dispatch({ type: "groupEntities", id: "g", ids: ["table", duplicateId] })
    engine.dispatch({ type: "moveEntities", ids: ["g"], delta: { x: 5, y: 5 } })
    expect(engine.getScene().entities.tablesById.get("table")?.header?.text).toBe("Panel")
    engine.dispatch({ type: "ungroupEntities", ids: ["g"] })
    engine.dispatch({ type: "updateTableHeader", id: "table", header: null })
    expect(engine.getScene().entities.tablesById.get("table")).not.toHaveProperty("header")
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("table")?.header?.text).toBe("Panel")
    expect(engine.dispatch({ type: "updateTableHeader", id: "table", header: { text: "bad", height: 0 } }).changed).toBe(false)
    expect(() => createDiagramEngine({ tables: [{ id: "bad-header", kind: "table", x: 0, y: 0, width: 1, height: 1, rowCount: 1, columnCount: 1, header: { text: "bad", height: Number.NaN } }] })).toThrow(TypeError)
    const minimumTable = createDiagramEngine({ tables: [{ id: "minimum", kind: "table", x: 0, y: 0, width: 1, height: 1, rowCount: 1, columnCount: 1, header: { text: "", height: 0.01 } }] })
    expect(minimumTable.getGeometrySnapshot("minimum")?.bounds).toEqual({ x: 0, y: -0.01, width: 1, height: 1.01 })
  })

  it("inserts and deletes table rows and columns while preserving neighbor data and size", () => {
    const engine = createDiagramEngine({ tables: [{ id: "t", kind: "table", x: 0, y: 0, width: 120, height: 60, rowCount: 2, columnCount: 2, cells: [[{ text: "a" }, { text: "b" }], [{ text: "c" }, { text: "d" }]] }] })
    engine.dispatch({ type: "insertTableRow", id: "t", index: 1, cells: [{ text: "x" }, { text: "y" }] })
    expect(engine.getScene().entities.tablesById.get("t")).toMatchObject({ rowCount: 3, rowHeights: [30, 15, 15], cells: [[{ text: "a" }, { text: "b" }], [{ text: "x" }, { text: "y" }], [{ text: "c" }, { text: "d" }]] })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("t")?.rowCount).toBe(2)
    engine.dispatch({ type: "redo" })
    engine.dispatch({ type: "deleteTableRow", id: "t", index: 1 })
    expect(engine.getScene().entities.tablesById.get("t")?.rowHeights).toEqual([30, 30])
    engine.dispatch({ type: "insertTableColumn", id: "t", index: 1, cells: [{ text: "m" }, { text: "n" }] })
    expect(engine.getScene().entities.tablesById.get("t")?.cells?.map((row) => row.map((cell) => cell.text))).toEqual([["a", "m", "b"], ["c", "n", "d"]])
    engine.dispatch({ type: "deleteTableColumn", id: "t", index: 1 })
    const finalTable = engine.getScene().entities.tablesById.get("t")!
    expect(finalTable.columnCount).toBe(2)
    expect(finalTable.cells?.map((row) => row.map((cell) => cell.text))).toEqual([["a", "b"], ["c", "d"]])
    expect(finalTable.columnWidths!.reduce((sum, size) => sum + size, 0)).toBe(120)
    expect(engine.dispatch({ type: "deleteTableRow", id: "t", index: 0 }).changed).toBe(true)
    expect(engine.dispatch({ type: "deleteTableRow", id: "t", index: 0 }).changed).toBe(false)
    expect(engine.dispatch({ type: "deleteTableColumn", id: "t", index: 0 }).changed).toBe(true)
    expect(engine.dispatch({ type: "deleteTableColumn", id: "t", index: 0 }).changed).toBe(false)
  })

  it("edits cells and alignment as undoable changes and validates cell/style commands", () => {
    const engine = createDiagramEngine({ tables: [{ id: "t", kind: "table", x: 0, y: 0, width: 100, height: 40, rowCount: 1, columnCount: 2 }] })
    engine.dispatch({ type: "updateTableCell", id: "t", row: 0, column: 1, cell: { text: "hello", horizontalAlign: "right", verticalAlign: "middle" } })
    expect(engine.getScene().entities.tablesById.get("t")?.cells?.[0]?.[1]).toMatchObject({ text: "hello", horizontalAlign: "right", verticalAlign: "middle" })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("t")?.cells?.[0]?.[1]?.text).toBe("")
    engine.dispatch({ type: "redo" })
    engine.dispatch({ type: "updateTableStyle", id: "t", style: { grid: { visible: false }, border: { radius: 10, stroke: { color: "#ff0000", width: 2, style: "dotted" } } } })
    expect(engine.getScene().entities.tablesById.get("t")?.style).toMatchObject({ grid: { visible: false }, border: { radius: 10, stroke: { color: "#ff0000", width: 2, style: "dotted" } } })
    expect(engine.dispatch({ type: "updateTableStyle", id: "t", style: { overflow: "wrap" } }).changed).toBe(true)
    expect(resolveDiagramTableLayout(engine.getScene().entities.tablesById.get("t")!).visibleCells[0]?.style.overflow).toBe("wrap")
    engine.dispatch({ type: "undo" })
    expect(resolveDiagramTableLayout(engine.getScene().entities.tablesById.get("t")!).visibleCells[0]?.style.overflow).toBe("clip")
    expect(engine.dispatch({ type: "updateTableCell", id: "t", row: 3, column: 0, cell: { text: "bad" } }).changed).toBe(false)
    expect(engine.dispatch({ type: "updateTableCell", id: "t", row: 0, column: 0, cell: { horizontalAlign: "justify" as unknown as "left" } }).changed).toBe(false)
    expect(engine.dispatch({ type: "updateTableStyle", id: "t", style: { border: { stroke: { width: -1 } } } }).changed).toBe(false)
  })

  it("resizes individual rows and columns as undoable geometry changes", () => {
    const engine = createDiagramEngine({ tables: [{ id: "t", kind: "table", x: 0, y: 0, width: 100, height: 40, rowCount: 2, columnCount: 2 }] })
    engine.dispatch({ type: "resizeTableRow", id: "t", index: 0, height: 30 })
    expect(engine.getScene().entities.tablesById.get("t")).toMatchObject({ height: 50, rowHeights: [30, 20] })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("t")).toMatchObject({ height: 40, rowHeights: [20, 20] })
    engine.dispatch({ type: "resizeTableRow", id: "t", index: 0, height: 28, policy: "fixed" })
    expect(engine.getScene().entities.tablesById.get("t")).toMatchObject({ height: 40, rowHeights: [28, 12] })
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "resizeTableColumn", id: "t", index: 1, width: 70 })
    expect(engine.getScene().entities.tablesById.get("t")).toMatchObject({ width: 120, columnWidths: [50, 70] })
    expect(engine.dispatch({ type: "resizeTableColumn", id: "t", index: 4, width: 100 }).changed).toBe(false)
    expect(engine.dispatch({ type: "resizeTableColumn", id: "t", index: 0, width: 0.5 }).changed).toBe(false)
    expect(engine.dispatch({ type: "resizeTableRow", id: "t", index: 0, height: 0.5 }).changed).toBe(false)
  })

  it("preserves fractional track sizes through repeated fixed-resize cycles", () => {
    const engine = createDiagramEngine({ tables: [{ id: "resize-stability", kind: "table", x: 0, y: 0, width: 49.75, height: 20, rowCount: 2, columnCount: 2, columnWidths: [12.5, 37.25], rowHeights: [7.5, 12.5] }] })
    for (let cycle = 0; cycle < 100; cycle += 1) {
      expect(engine.dispatch({ type: "resizeTableColumn", id: "resize-stability", index: 0, width: 17.25, policy: "fixed" }).changed).toBe(true)
      expect(engine.dispatch({ type: "resizeTableColumn", id: "resize-stability", index: 0, width: 12.5, policy: "fixed" }).changed).toBe(true)
      expect(engine.dispatch({ type: "resizeTableRow", id: "resize-stability", index: 0, height: 9.25, policy: "fixed" }).changed).toBe(true)
      expect(engine.dispatch({ type: "resizeTableRow", id: "resize-stability", index: 0, height: 7.5, policy: "fixed" }).changed).toBe(true)
    }
    const table = engine.getScene().entities.tablesById.get("resize-stability")!
    expect(table.columnWidths?.[0]).toBeCloseTo(12.5, 12)
    expect(table.columnWidths?.[1]).toBeCloseTo(37.25, 12)
    expect(table.rowHeights?.[0]).toBeCloseTo(7.5, 12)
    expect(table.rowHeights?.[1]).toBeCloseTo(12.5, 12)
    expect(table.columnWidths!.reduce((sum, value) => sum + value, 0)).toBeCloseTo(49.75, 12)
    expect(table.rowHeights!.reduce((sum, value) => sum + value, 0)).toBeCloseTo(20, 12)
  })

  it("previews a rotated table row resize and commits exactly once on pointer up", () => {
    const engine = createDiagramEngine({
      tables: [{ id: "rotated-table", kind: "table", x: 10, y: 20, width: 100, height: 40, rowCount: 2, columnCount: 2, rotation: 90 }],
      viewport: { x: 0, y: 0, width: 300, height: 200, zoom: 0.5 },
    })
    const frames: Array<() => void> = []
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => frames.push(callback) })
    const revision = engine.getDocumentRevision()
    const undoDepth = engine.getDiagnostics().undoDepth
    expect(interaction.beginTableResizeHandle("rotated-table", "row", 0, { id: 41, point: { x: 100, y: 100 } })).toBe(true)
    interaction.pointerMove({ id: 41, point: { x: 90, y: 100 } })
    frames.shift()?.()
    expect(interaction.getSnapshot().tableResizePreview).toMatchObject({ axis: "row", index: 0, size: 30, width: 100, height: 50 })
    expect(engine.getScene().entities.tablesById.get("rotated-table")?.rowHeights).toEqual([20, 20])
    expect(engine.getDocumentRevision()).toBe(revision)
    expect(engine.getDiagnostics().undoDepth).toBe(undoDepth)
    interaction.pointerUp({ id: 41, point: { x: 90, y: 100 } })
    expect(engine.getScene().entities.tablesById.get("rotated-table")).toMatchObject({ height: 50, rowHeights: [30, 20], rotation: 90 })
    expect(engine.getDiagnostics().undoDepth).toBe(undoDepth + 1)
    expect(engine.getGeometrySnapshot("rotated-table")?.unrotatedBounds).toMatchObject({ width: 100, height: 50 })
    expect(engine.getGeometrySnapshot("rotated-table")?.bounds).toMatchObject({ width: 50, height: 100 })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("rotated-table")?.rowHeights).toEqual([20, 20])
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.tablesById.get("rotated-table")?.rowHeights).toEqual([30, 20])
    engine.dispatch({ type: "resizeTableColumn", id: "rotated-table", index: 0, width: 70 })
    expect(engine.getScene().entities.tablesById.get("rotated-table")).toMatchObject({ width: 120, columnWidths: [70, 50] })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("rotated-table")).toMatchObject({ width: 100, columnWidths: [50, 50] })
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.tablesById.get("rotated-table")).toMatchObject({ width: 120, columnWidths: [70, 50] })
  })

  it("previews fixed track resizing in a transformed retained group and commits the exact candidate", () => {
    const engine = createDiagramEngine({
      tables: [{ id: "fixed-table", kind: "table", x: 10, y: 20, width: 100, height: 40, rowCount: 1, columnCount: 2, columnWidths: [40, 60], rowHeights: [40] }],
      nodes: [{ id: "fixed-sibling", kind: "node", x: 140, y: 20, width: 20, height: 20 }],
    })
    engine.dispatch({ type: "groupEntities", id: "fixed-group", ids: ["fixed-table", "fixed-sibling"] })
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "fixed-group", rotation: 90 }] })
    engine.dispatch({ type: "flipEntities", ids: ["fixed-group"], axis: "horizontal" })
    const boundaryStart = engine.localToWorld("fixed-table", { x: 40, y: 20 })!
    const boundaryNext = engine.localToWorld("fixed-table", { x: 50, y: 20 })!
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    const undoDepth = engine.getDiagnostics().undoDepth
    expect(interaction.beginTableResizeHandle("fixed-table", "column", 0, { id: 71, point: boundaryStart }, "fixed")).toBe(true)
    interaction.pointerMove({ id: 71, point: boundaryNext })
    const preview = interaction.getSnapshot().tableResizePreview!
    expect(preview).toMatchObject({ policy: "fixed", size: 50, width: 100, columnWidths: [50, 50] })
    expect(engine.getScene().entities.tablesById.get("fixed-table")?.columnWidths).toEqual([40, 60])
    interaction.pointerUp({ id: 71, point: boundaryNext })
    expect(engine.getScene().entities.tablesById.get("fixed-table")?.columnWidths).toEqual(preview.columnWidths)
    expect(engine.getScene().entities.tablesById.get("fixed-table")?.width).toBe(preview.width)
    expect(engine.getDiagnostics().undoDepth).toBe(undoDepth + 1)
    interaction.dispose()
  })

  it("cancels transient table axis resize without changing scene or history", () => {
    const engine = createDiagramEngine({ tables: [{ id: "cancel-table", kind: "table", x: 0, y: 0, width: 100, height: 40, rowCount: 2, columnCount: 2 }] })
    const frames: Array<() => void> = []
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => frames.push(callback) })
    const before = engine.serialize()
    const undoDepth = engine.getDiagnostics().undoDepth
    interaction.beginTableResizeHandle("cancel-table", "column", 0, { id: 42, point: { x: 50, y: 20 } })
    interaction.pointerMove({ id: 42, point: { x: 80, y: 20 } })
    frames.shift()?.()
    expect(interaction.getSnapshot().tableResizePreview?.columnWidths).toEqual([80, 50])
    interaction.cancel()
    expect(interaction.getSnapshot().tableResizePreview).toBeNull()
    expect(engine.serialize()).toEqual(before)
    expect(engine.getDiagnostics().undoDepth).toBe(undoDepth)
  })

  it("applies table construction and edits atomically in one batch history entry", () => {
    const engine = createDiagramEngine()
    const result = engine.dispatchBatch([
      { type: "createTable", table: { id: "t", kind: "table", x: 0, y: 0, width: 100, height: 40, rowCount: 1, columnCount: 1 } },
      { type: "insertTableRow", id: "t", index: 1, cells: [{ text: "second" }] },
      { type: "updateTableCell", id: "t", row: 1, column: 0, cell: { horizontalAlign: "right" } },
    ])
    expect(result).toMatchObject({ ok: true, changed: true })
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    expect(engine.getScene().entities.tablesById.get("t")?.cells?.[1]?.[0]).toMatchObject({ text: "second", horizontalAlign: "right" })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.has("t")).toBe(false)
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.tablesById.get("t")?.rowCount).toBe(2)
  })

  it("previews and commits table resize with scaled row and column sizes", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine({
      tables: [{ id: "t", kind: "table", x: 0, y: 0, width: 100, height: 50, rowCount: 2, columnCount: 2, rowHeights: [20, 30], columnWidths: [40, 60] }],
      selection: { ids: ["t"], primaryId: "t" },
    })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback) })
    expect(controller.beginResizeHandle("t", "se", { id: 4, point: { x: 100, y: 50 } })).toBe(true)
    controller.pointerMove({ id: 4, point: { x: 150, y: 100 } })
    callbacks.shift()?.()
    expect(controller.getSnapshot().resizePreview).toMatchObject({ id: "t", width: 150, height: 100 })
    expect(controller.getPreviewGeometry("t")?.bounds).toEqual({ x: 0, y: 0, width: 150, height: 100 })
    expect(engine.getScene().entities.tablesById.get("t")).toMatchObject({ width: 100, height: 50 })
    controller.pointerUp({ id: 4, point: { x: 150, y: 100 } })
    expect(engine.getScene().entities.tablesById.get("t")).toMatchObject({ width: 150, height: 100, rowHeights: [40, 60], columnWidths: [60, 90] })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("t")).toMatchObject({ width: 100, height: 50, rowHeights: [20, 30], columnWidths: [40, 60] })
  })

  it("does not expose destructive resize previews for retained groups", () => {
    const engine = createDiagramEngine({
      tables: [
        { id: "a", kind: "table", x: 0, y: 0, width: 100, height: 50, rowCount: 1, columnCount: 1 },
        { id: "b", kind: "table", x: 150, y: 0, width: 50, height: 50, rowCount: 1, columnCount: 1 },
      ],
    })
    engine.dispatch({ type: "groupEntities", id: "g", ids: ["a", "b"] })
    const controller = createDiagramInteractionController(engine, { snap: { enabled: false } })
    expect(controller.beginResizeHandle("g", "se", { id: 5, point: { x: 200, y: 50 } })).toBe(false)
    expect(engine.getScene().entities.tablesById.get("a")?.width).toBe(100)
    expect(engine.getScene().entities.tablesById.get("b")?.width).toBe(50)
  })

  it("integrates table hit testing, selection, movement, resize, clipboard, duplicate, and delete", () => {
    const engine = createDiagramEngine({ tables: [{ id: "t", kind: "table", x: 10, y: 20, width: 100, height: 40, rowCount: 2, columnCount: 2, cells: [[{ text: "a" }, { text: "b" }], [{ text: "c" }, { text: "d" }]] }] })
    expect(engine.hitTest({ x: 15, y: 25 })?.id).toBe("t")
    const table = engine.getScene().entities.tablesById.get("t")!
    expect(getDiagramTableCellAt(table, { x: 15, y: 25 })).toEqual({ row: 0, column: 0 })
    expect(getDiagramTableCellAt(table, { x: 90, y: 50 })).toEqual({ row: 1, column: 1 })
    expect(getDiagramTableCellAt(table, { x: 200, y: 200 })).toBeNull()
    engine.dispatch({ type: "setSelection", selection: { ids: ["t"], primaryId: "t" } })
    engine.dispatch({ type: "moveEntities", ids: ["t"], delta: { x: 5, y: 7 } })
    expect(engine.getScene().entities.tablesById.get("t")).toMatchObject({ x: 15, y: 27 })
    engine.dispatch({ type: "resizeEntities", entries: [{ id: "t", width: 200, height: 80 }] })
    expect(engine.getScene().entities.tablesById.get("t")).toMatchObject({ width: 200, height: 80, columnWidths: [100, 100], rowHeights: [40, 40] })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.get("t")).toMatchObject({ width: 100, height: 40, columnWidths: [50, 50], rowHeights: [20, 20] })
    const clipboard = engine.exportSelection()
    expect(engine.canPaste(clipboard)).toBe(true)
    engine.importClipboard(clipboard, { x: 30, y: 40 })
    const pasted = [...engine.getScene().entities.tablesById.values()].find((entity) => entity.id !== "t")!
    expect(pasted.id).not.toBe("t")
    expect(pasted.cells?.map((row) => row.map((cell) => cell.text))).toEqual(engine.getScene().entities.tablesById.get("t")?.cells?.map((row) => row.map((cell) => cell.text)))
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "setSelection", selection: { ids: ["t"], primaryId: "t" } })
    engine.duplicateSelection()
    expect(engine.getScene().entities.tablesById.size).toBe(2)
    engine.dispatch({ type: "deleteSelection" })
    expect(engine.getScene().entities.tablesById.size).toBe(1)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.tablesById.size).toBe(2)
  })

  it("groups, moves, resizes, serializes, and ungroups entities through public commands", () => {
    const engine = createDiagramEngine({
      shapes: [
        { id: "a", kind: "shape", shape: "rect", x: 0, y: 0, width: 20, height: 10 },
        { id: "b", kind: "shape", shape: "rect", x: 40, y: 0, width: 20, height: 10 },
      ],
    })
    expect(engine.dispatch({ type: "groupEntities", id: "g", ids: ["a", "b"] }).changed).toBe(true)
    expect(engine.getScene().entities.groupsById.get("g")?.childIds).toEqual(["a", "b"])
    expect(engine.canMove(["g"])).toBe(true)
    expect(engine.canResize(["g"])).toBe(false)
    expect(engine.getGeometrySnapshot("g")?.bounds).toEqual({ x: 0, y: 0, width: 60, height: 10 })

    engine.dispatch({ type: "moveEntities", ids: ["g"], delta: { x: 10, y: 5 } })
    expect(engine.getScene().entities.shapesById.get("a")).toMatchObject({ x: 0, y: 0 })
    expect(engine.getScene().entities.shapesById.get("b")).toMatchObject({ x: 40, y: 0 })
    expect(engine.getGeometrySnapshot("a")?.bounds).toEqual({ x: 10, y: 5, width: 20, height: 10 })
    expect(engine.dispatch({ type: "resizeEntities", entries: [{ id: "g", x: 10, y: 5, width: 120, height: 20 }] }).changed).toBe(false)

    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.shapesById.get("b")).toMatchObject({ x: 40, y: 0, width: 20, height: 10 })
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.shapesById.get("b")).toMatchObject({ x: 40, y: 0, width: 20, height: 10 })
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.shapesById.get("a")).toMatchObject({ x: 0, y: 0, width: 20, height: 10 })
    engine.dispatch({ type: "redo" })
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.groupsById.get("g")?.childIds).toEqual(["a", "b"])

    const restored = createDiagramEngine(engine.serialize())
    expect(restored.serialize().groups).toEqual(engine.serialize().groups)
    const documentRestored = createDiagramEngine(deserializeScene(engine.serialize()))
    expect(documentRestored.getGeometrySnapshot("g")?.bounds).toEqual(engine.getGeometrySnapshot("g")?.bounds)
    const document = createDiagramEngine(deserializeDiagramDocument(engine.serializeDocument()))
    expect(document.getScene().entities.groupsById.get("g")?.childIds).toEqual(["a", "b"])

    engine.dispatch({ type: "ungroupEntities", ids: ["g"] })
    expect(engine.getScene().entities.groupsById.has("g")).toBe(false)
    expect(engine.getScene().entities.shapesById.has("a")).toBe(true)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.groupsById.get("g")?.childIds).toEqual(["a", "b"])
  })

  it("copies, duplicates, and deletes groups with port and edge references intact", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "n1", kind: "node", x: 0, y: 0, width: 20, height: 20, portIds: ["p1"] },
        { id: "n2", kind: "node", x: 80, y: 0, width: 20, height: 20, portIds: ["p2"] },
      ],
      ports: [
        { id: "p1", kind: "port", nodeId: "n1", x: 20, y: 10 },
        { id: "p2", kind: "port", nodeId: "n2", x: 0, y: 10 },
      ],
      edges: [{ id: "e", kind: "edge", source: { kind: "port", portId: "p1" }, target: { kind: "port", portId: "p2" }, points: [{ x: 50, y: 4 }] }],
    })
    engine.dispatch({ type: "groupEntities", id: "g", ids: ["n1", "n2"] })
    const clipboard = engine.exportSelection()
    expect(clipboard.groups?.[0]?.childIds).toEqual(["n1", "n2"])
    expect(engine.canPaste(clipboard)).toBe(true)
    engine.importClipboard(clipboard, { x: 10, y: 20 })
    const pastedGroup = [...engine.getScene().entities.groupsById.values()].find((group) => group.id !== "g")!
    const pastedNodes = pastedGroup.childIds
    const pastedEdge = [...engine.getScene().entities.edgesById.values()].find((edge) => edge.id !== "e")!
    expect(pastedEdge.source.kind).toBe("port")
    if (pastedEdge.source.kind === "port") expect(engine.getScene().entities.portsById.get(pastedEdge.source.portId)?.nodeId).toBe(pastedNodes[0])
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "setSelection", selection: { ids: ["g"], primaryId: "g" } })
    engine.duplicateSelection({ x: 30, y: 30 })
    expect(engine.getScene().entities.groupsById.size).toBe(2)
    engine.dispatch({ type: "deleteSelection" })
    expect(engine.getScene().entities.groupsById.size).toBe(1)
    expect(engine.getScene().entities.nodesById.size).toBe(2)
    expect(engine.getScene().entities.edgesById.size).toBe(1)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.groupsById.size).toBe(2)
    expect([...engine.getScene().entities.edgesById.values()]).toHaveLength(2)
  })

  it("applies clipboard offsets to free edge endpoints and waypoints without moving attachments", () => {
    const initial = {
      nodes: [{ id: "host", kind: "node" as const, x: 300, y: 0, width: 40, height: 40, portIds: ["host-port"] }],
      ports: [{ id: "host-port", kind: "port" as const, nodeId: "host", x: 0, y: 20 }],
      edges: [
        { id: "free", kind: "edge" as const, source: { kind: "point" as const, point: { x: 0, y: 0 } }, target: { kind: "point" as const, point: { x: 100, y: 0 } }, points: [{ x: 50, y: 20 }] },
        { id: "mixed", kind: "edge" as const, source: { kind: "port" as const, portId: "host-port" }, target: { kind: "point" as const, point: { x: 200, y: 30 } }, points: [{ x: 250, y: 25 }] },
      ],
    }
    const engine = createDiagramEngine(initial)
    engine.dispatch({ type: "setSelection", selection: { ids: ["host", "free", "mixed"], primaryId: "free" } })
    const clipboard = engine.exportSelection()
    expect(engine.importClipboard(clipboard, { x: 100, y: 50 }).changed).toBe(true)
    const freeCopy = [...engine.getScene().entities.edgesById.values()].find((edge) => edge.id !== "free" && edge.id !== "mixed" && edge.source.kind === "point" && edge.target.kind === "point")!
    expect(freeCopy).toMatchObject({ source: { kind: "point", point: { x: 100, y: 50 } }, target: { kind: "point", point: { x: 200, y: 50 } }, points: [{ x: 150, y: 70 }] })
    const mixedCopy = [...engine.getScene().entities.edgesById.values()].find((edge) => edge.id !== "free" && edge.id !== "mixed" && edge.source.kind === "port")!
    expect(mixedCopy).toMatchObject({ source: { kind: "port", portId: expect.not.stringMatching(/^host-port$/) }, target: { kind: "point", point: { x: 300, y: 80 } }, points: [{ x: 350, y: 75 }] })
    expect(engine.getGeometrySnapshot(mixedCopy.id)?.path?.[0]).toEqual(engine.getGeometrySnapshot(mixedCopy.source.kind === "port" ? mixedCopy.source.portId : "")?.point)

    const zeroOffset = createDiagramEngine(initial)
    zeroOffset.dispatch({ type: "setSelection", selection: { ids: ["host", "free", "mixed"], primaryId: "free" } })
    const zeroClipboard = zeroOffset.exportSelection()
    zeroOffset.importClipboard(zeroClipboard, { x: 0, y: 0 })
    const zeroCopy = [...zeroOffset.getScene().entities.edgesById.values()].find((edge) => edge.id !== "free" && edge.id !== "mixed" && edge.source.kind === "point")!
    expect(zeroCopy).toMatchObject({ source: { point: { x: 0, y: 0 } }, target: { point: { x: 100, y: 0 } }, points: [{ x: 50, y: 20 }] })
  })

  it("validates nested group hierarchy and supports groups in transact", () => {
    const invalid = { shapes: [{ id: "s", kind: "shape" as const, shape: "rect", x: 0, y: 0, width: 10, height: 10 }], groups: [{ id: "g", kind: "group" as const, childIds: ["s", "missing"] }] }
    expect(() => createDiagramEngine(invalid)).toThrow(/Invalid group/)
    const engine = createDiagramEngine()
    engine.transact(() => ({
      shapes: [...invalid.shapes, { id: "s2", kind: "shape" as const, shape: "rect", x: 20, y: 0, width: 10, height: 10 }],
      groups: [{ id: "g", kind: "group" as const, childIds: ["s", "s2"] }],
    }))
    expect(engine.getScene().entities.groupsById.has("g")).toBe(true)
    expect(() => deserializeScene({ ...engine.serialize(), groups: [{ id: "nested", kind: "group", childIds: ["g", "s"] }, { id: "cycle", kind: "group", childIds: ["nested", "g"] }] })).toThrow(/already grouped|cycle/)
    expect(() => deserializeScene({ ...engine.serialize(), groups: [{ id: "nested", kind: "group", childIds: ["g", "s"] }, { id: "cycle", kind: "group", childIds: ["nested", "g", "s"] }] })).toThrow(/already grouped/)
    expect(() => createDiagramEngine({ shapes: [{ id: "s1", kind: "shape", shape: "rect", x: 0, y: 0, width: 1, height: 1 }, { id: "s2", kind: "shape", shape: "rect", x: 1, y: 0, width: 1, height: 1 }], groups: [{ id: "g1", kind: "group", childIds: ["g2", "s1"], x: 0, y: 0 }, { id: "g2", kind: "group", childIds: ["g1", "s2"], x: 0, y: 0 }] })).toThrow(/cycle/)
  })

  it("does not partially delete a group when a dependent port is protected", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "n1", kind: "node", x: 0, y: 0, width: 20, height: 20, portIds: ["p1"] },
        { id: "n2", kind: "node", x: 40, y: 0, width: 20, height: 20 },
      ],
      ports: [{ id: "p1", kind: "port", nodeId: "n1", x: 20, y: 10, metadata: { locked: true } }],
    })
    engine.dispatch({ type: "groupEntities", id: "g", ids: ["n1", "n2"] })
    const before = engine.getScene()
    expect(engine.dispatch({ type: "deleteSelection" }).changed).toBe(false)
    expect(engine.getScene()).toBe(before)
    expect(engine.getScene().entities.groupsById.has("g")).toBe(true)
    expect(engine.getScene().entities.portsById.has("p1")).toBe(true)
  })

  it("applies graph batches atomically with one undo entry and document revision guard", () => {
    const engine = createDiagramEngine()
    const initialRevision = engine.getDocumentRevision()
    const result = engine.dispatchBatch([
      { type: "createNode", node: { id: "n1", kind: "node", x: 0, y: 0, width: 20, height: 20 } },
      { type: "createPort", port: { id: "p1", kind: "port", nodeId: "n1", x: 20, y: 10 } },
      { type: "createEdge", edge: { id: "e1", kind: "edge", source: { kind: "port", portId: "p1" }, target: { kind: "point", point: { x: 50, y: 10 } } } },
    ], { expectedRevision: initialRevision })
    expect(result.ok).toBe(true)
    expect(engine.canUndo()).toBe(true)
    expect(engine.getScene().entities.edgesById.has("e1")).toBe(true)
    expect(engine.getScene().entities.nodesById.get("n1")?.portIds).toContain("p1")
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.has("n1")).toBe(false)
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.edgesById.has("e1")).toBe(true)
  })

  it("previews command batches without publishing or changing revisions and history", () => {
    const engine = createDiagramEngine()
    let publications = 0
    const subscription = engine.subscribe(() => { publications += 1 })
    const publicationCount = publications
    const revision = engine.getDocumentRevision()
    const undoDepth = engine.getDiagnostics().undoDepth
    const commands = [
      { type: "createNode", node: { id: "preview-node", kind: "node", x: 0, y: 0, width: 20, height: 20 } },
      { type: "createPort", port: { id: "preview-port", kind: "port", nodeId: "preview-node", x: 20, y: 10 } },
    ] as const
    const preview = engine.previewBatch(commands, { expectedRevision: revision })
    expect(preview).toMatchObject({ ok: true, changed: true, documentRevision: revision, affectedIds: ["preview-node", "preview-port"] })
    expect(preview.scene?.nodes).toHaveLength(1)
    expect(preview.scene?.ports).toHaveLength(1)
    expect(engine.getScene().entities.nodesById.size).toBe(0)
    expect(engine.getDocumentRevision()).toBe(revision)
    expect(engine.getDiagnostics().undoDepth).toBe(undoDepth)
    expect(publications).toBe(publicationCount)
    const rejected = engine.previewBatch([...commands, { type: "createPort", port: { id: "bad", kind: "port", nodeId: "missing", x: 0, y: 0 } } as const])
    expect(rejected).toMatchObject({ ok: false, failedCommandIndex: 2, reason: "invalid-command" })
    expect(publications).toBe(publicationCount)
    subscription.unsubscribe()
  })

  it("guards batch preview and commit with explicit document revisions while allowing view changes", () => {
    const engine = createDiagramEngine()
    const expectedDocumentRevision = engine.getDocumentRevision()
    const commands = [{ type: "createNode", node: { id: "guarded", kind: "node" as const, x: 0, y: 0, width: 20, height: 20 } }] as const
    const preview = engine.previewBatch(commands, { expectedDocumentRevision })
    expect(preview.ok).toBe(true)
    engine.dispatch({ type: "setViewport", viewport: { x: 15 } })
    engine.dispatch({ type: "setSelection", selection: { ids: [], primaryId: null } })
    const commit = engine.dispatchBatch(commands, { expectedDocumentRevision })
    expect(commit.ok).toBe(true)
    expect(engine.getScene().entities.nodesById.has("guarded")).toBe(true)
    expect(engine.serialize().nodes).toEqual(preview.scene?.nodes)
    const contentRevision = engine.getDocumentRevision()
    const noOpRevision = engine.getDiagnostics().revision
    expect(engine.dispatchBatch([], { expectedRevision: contentRevision, expectedDocumentRevision: contentRevision }).changed).toBe(false)
    expect(engine.getDocumentRevision()).toBe(contentRevision)
    expect(engine.getDiagnostics().revision).toBe(noOpRevision)

    const stale = engine.previewBatch([{ type: "createNode", node: { id: "stale-preview", kind: "node", x: 0, y: 0, width: 10, height: 10 } }], { expectedDocumentRevision })
    expect(stale).toMatchObject({ ok: false, reason: "revision-mismatch" })
    const beforeStaleCommit = engine.getScene()
    const beforeUndoDepth = engine.getDiagnostics().undoDepth
    let publications = 0
    const subscription = engine.subscribe(() => { publications += 1 })
    const publicationsBeforeCommit = publications
    const staleCommit = engine.dispatchBatch([{ type: "createNode", node: { id: "stale-commit", kind: "node", x: 0, y: 0, width: 10, height: 10 } }], { expectedDocumentRevision })
    expect(staleCommit).toMatchObject({ ok: false, reason: "revision-mismatch" })
    expect(engine.getScene()).toBe(beforeStaleCommit)
    expect(engine.getDiagnostics().undoDepth).toBe(beforeUndoDepth)
    expect(publications).toBe(publicationsBeforeCommit)
    subscription.unsubscribe()
    const beforeUndoRevision = engine.getDocumentRevision()
    engine.dispatch({ type: "undo" })
    expect(engine.getDocumentRevision()).toBe(beforeUndoRevision + 1)
    engine.dispatch({ type: "redo" })
    expect(engine.getDocumentRevision()).toBe(beforeUndoRevision + 2)
  })

  it("makes caller-identified batches idempotent and rejects reused IDs with different content", () => {
    const engine = createDiagramEngine()
    const commands = [{ type: "createNode", node: { id: "once", kind: "node", x: 0, y: 0, width: 20, height: 20 } }] as const
    const first = engine.dispatchBatch(commands, { operationId: "request-42" })
    const duplicate = engine.dispatchBatch(commands, { operationId: "request-42" })
    expect(duplicate).toEqual(first)
    const preconditionConflict = engine.dispatchBatch(commands, { operationId: "request-42", expectedDocumentRevision: 0 })
    expect(preconditionConflict).toMatchObject({ ok: false, reason: "operation-id-conflict" })
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    const conflict = engine.dispatchBatch([{ type: "createNode", node: { id: "other", kind: "node", x: 0, y: 0, width: 20, height: 20 } }], { operationId: "request-42" })
    expect(conflict).toMatchObject({ ok: false, reason: "operation-id-conflict" })
    expect(engine.getScene().entities.nodesById.has("other")).toBe(false)
  })

  it("rejects a batch without publishing or changing redo, and does not conflict on viewport changes", () => {
    const engine = createDiagramEngine()
    engine.dispatch({ type: "createNode", node: { id: "n1", kind: "node", x: 0, y: 0, width: 20, height: 20 } })
    engine.dispatch({ type: "undo" })
    const before = engine.getScene()
    let publications = 0
    const subscription = engine.subscribe(() => { publications += 1 })
    const beforePublications = publications
    const rejected = engine.dispatchBatch([
      { type: "createNode", node: { id: "n2", kind: "node", x: 0, y: 0, width: 10, height: 10 } },
      { type: "createEdge", edge: { id: "bad", kind: "edge", source: { kind: "node", nodeId: "missing" }, target: { kind: "point", point: { x: 0, y: 0 } } } },
    ])
    expect(rejected).toMatchObject({ ok: false, failedCommandIndex: 1, reason: "invalid-command" })
    expect(engine.getScene()).toBe(before)
    expect(publications).toBe(beforePublications)
    expect(engine.canRedo()).toBe(true)
    const documentRevision = engine.getDocumentRevision()
    engine.dispatch({ type: "setViewport", viewport: { x: 10 } })
    expect(engine.dispatchBatch([{ type: "createNode", node: { id: "n3", kind: "node", x: 0, y: 0, width: 10, height: 10 } }], { expectedRevision: documentRevision }).ok).toBe(true)
    subscription.unsubscribe()
  })

  it("reconnects endpoints and restores deletion render order through repeated history cycles", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "n", kind: "node", x: 0, y: 0, width: 20, height: 20 }],
      ports: [{ id: "p", kind: "port", nodeId: "n", x: 20, y: 10 }],
      edges: [{ id: "e", kind: "edge", source: { kind: "port", portId: "p" }, target: { kind: "point", point: { x: 50, y: 10 } }, points: [{ x: 35, y: 10 }] }],
      shapes: [{ id: "s", kind: "shape", shape: "rect", x: 0, y: 0, width: 20, height: 20 }],
    })
    const order = engine.getRenderOrder({ includePorts: true })
    engine.dispatch({ type: "reconnectEdgeEndpoint", id: "e", endpoint: "target", connection: { kind: "node", nodeId: "n" } })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.get("e")?.target).toEqual({ kind: "point", point: { x: 50, y: 10 } })
    engine.dispatch({ type: "deleteEntities", ids: ["n"] })
    engine.dispatch({ type: "undo" })
    expect(engine.getRenderOrder({ includePorts: true })).toEqual(order)
    engine.dispatch({ type: "redo" })
    engine.dispatch({ type: "undo" })
    expect(engine.getRenderOrder({ includePorts: true })).toEqual(order)
  })

  it("keeps vertex ports on their original vertex through insert, remap, history, and load", () => {
    const engine = createDiagramEngine({
      shapes: [{ id: "host-path", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 20, points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }] }],
      ports: [{ id: "vertex-port", kind: "port", hostId: "host-path", anchor: { kind: "vertex", index: 1 } }],
      edges: [{ id: "wire", kind: "edge", source: { kind: "port", portId: "vertex-port" }, target: { kind: "point", point: { x: 80, y: 40 } } }],
    })
    expect(engine.getGeometrySnapshot("vertex-port")?.point).toEqual({ x: 50, y: 0 })
    expect(engine.dispatch({ type: "insertPathVertex", id: "host-path", index: 1, point: { x: 25, y: 0 } }).changed).toBe(true)
    expect(engine.getScene().entities.portsById.get("vertex-port")?.anchor).toEqual({ kind: "vertex", index: 2 })
    expect(engine.getGeometrySnapshot("vertex-port")?.point).toEqual({ x: 50, y: 0 })
    const saved = engine.serialize()
    expect(createDiagramEngine(deserializeScene(saved)).getGeometrySnapshot("vertex-port")?.point).toEqual({ x: 50, y: 0 })

    expect(engine.dispatch({ type: "removePathVertex", id: "host-path", index: 2 }).changed).toBe(false)
    const revision = engine.getDocumentRevision()
    expect(engine.dispatch({ type: "removePathVertex", id: "host-path", index: 2, portRemaps: { "vertex-port": { hostId: "host-path", anchor: { kind: "vertex", index: 1 } } } }).changed).toBe(true)
    expect(engine.getScene().entities.portsById.get("vertex-port")?.anchor).toEqual({ kind: "vertex", index: 1 })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.portsById.get("vertex-port")?.anchor).toEqual({ kind: "vertex", index: 2 })
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.edgesById.get("wire")?.source).toEqual({ kind: "port", portId: "vertex-port" })
    expect(engine.getDocumentRevision()).toBeGreaterThan(revision)
    const replacement = [{ x: 0, y: 0 }, { x: 75, y: 10 }]
    expect(engine.dispatch({ type: "updateShapePath", id: "host-path", points: replacement }).changed).toBe(false)
    expect(engine.dispatch({ type: "updateShapePath", id: "host-path", points: replacement, portRemaps: { "vertex-port": { hostId: "host-path", anchor: { kind: "vertex", index: 1 } } } }).changed).toBe(true)
    expect(engine.getGeometrySnapshot("vertex-port")?.point).toEqual({ x: 75, y: 10 })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.portsById.get("vertex-port")?.anchor).toEqual({ kind: "vertex", index: 1 })
  })

  it("treats port owner links as canonical and diagnoses stale node port order hints", () => {
    const scene = {
      nodes: [
        { id: "n1", kind: "node" as const, x: 0, y: 0, width: 20, height: 20, portIds: ["p2", "stale"] },
        { id: "n2", kind: "node" as const, x: 40, y: 0, width: 20, height: 20, portIds: ["p1"] },
      ],
      ports: [
        { id: "p1", kind: "port" as const, nodeId: "n1", x: 20, y: 10 },
        { id: "p2", kind: "port" as const, nodeId: "n2", x: 0, y: 10 },
      ],
    }
    expect(validateDiagramScene(scene)).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "port-owner-hint-conflict", severity: "warning", entityIds: ["n1", "p2"] }),
      expect.objectContaining({ code: "port-owner-hint-conflict", severity: "warning", entityIds: ["n1", "stale"] }),
      expect.objectContaining({ code: "port-owner-hint-conflict", severity: "warning", entityIds: ["n2", "p1"] }),
    ]))
    const engine = createDiagramEngine(scene)
    expect(engine.getScene().entities.nodesById.get("n1")?.portIds).toEqual(["p1"])
    expect(engine.getScene().entities.nodesById.get("n2")?.portIds).toEqual(["p2"])
    expect(engine.getGeometrySnapshot("p1")?.hostId).toBe("n1")
    expect(engine.getGeometrySnapshot("p2")?.hostId).toBe("n2")
  })

  it("removes a port from its owner and restores the graph consistently", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "n", kind: "node", x: 0, y: 0, width: 20, height: 20, portIds: ["p"] }],
      ports: [{ id: "p", kind: "port", nodeId: "n", x: 20, y: 10 }],
      edges: [{ id: "e", kind: "edge", source: { kind: "port", portId: "p" }, target: { kind: "point", point: { x: 50, y: 10 } } }],
    })
    engine.dispatch({ type: "deleteEntities", ids: ["p"] })
    expect(engine.getScene().entities.portsById.has("p")).toBe(false)
    expect(engine.getScene().entities.edgesById.has("e")).toBe(false)
    expect(engine.getScene().entities.nodesById.get("n")?.portIds).toEqual([])
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.portsById.has("p")).toBe(true)
    expect(engine.getScene().entities.edgesById.has("e")).toBe(true)
    expect(engine.getScene().entities.nodesById.get("n")?.portIds).toEqual(["p"])
  })

  it("anchors ports to line vertices, transformed shapes, and groups with stable point geometry", () => {
    const engine = createDiagramEngine({
      shapes: [
        { id: "line", kind: "shape", shape: "line", x: 0, y: 0, width: 80, height: 0 },
        { id: "path", kind: "shape", shape: "line", x: 100, y: 30, width: 80, height: 30, points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 80, y: 30 }] },
        { id: "transformed", kind: "shape", shape: "rect", x: 250, y: 0, width: 40, height: 20, rotation: 90, flipX: true },
        { id: "g-a", kind: "shape", shape: "rect", x: 350, y: 0, width: 20, height: 20 },
        { id: "g-b", kind: "shape", shape: "rect", x: 380, y: 0, width: 20, height: 20 },
      ],
      groups: [{ id: "group", kind: "group", childIds: ["g-a", "g-b"] }],
      ports: [
        { id: "line-start", kind: "port", hostId: "line", anchor: { kind: "vertex", index: 0 } },
        { id: "path-bend", kind: "port", hostId: "path", anchor: { kind: "vertex", index: 1 } },
        { id: "rotated-point", kind: "port", hostId: "transformed", anchor: { kind: "local", x: 0, y: 5 } },
        { id: "group-point", kind: "port", hostId: "group", anchor: { kind: "local", x: 10, y: 5 } },
      ],
    })
    expect(engine.getGeometrySnapshot("line-start")).toMatchObject({ point: { x: 0, y: 0 }, hostId: "line", anchor: { kind: "vertex", index: 0 } })
    expect(engine.getGeometrySnapshot("path-bend")?.point).toEqual({ x: 140, y: 30 })
    expect(engine.getGeometrySnapshot("rotated-point")?.point).toEqual({ x: 275, y: 30 })
    expect(engine.getGeometrySnapshot("group-point")?.point).toEqual({ x: 360, y: 5 })
    expect(() => createDiagramEngine({ shapes: [{ id: "s", kind: "shape", shape: "rect", x: 0, y: 0, width: 20, height: 20 }], ports: [{ id: "dangling", kind: "port", hostId: "missing", anchor: { kind: "local", x: 0, y: 0 } }] })).toThrow(/Invalid port anchor/)
    expect(() => createDiagramEngine({ shapes: [{ id: "s", kind: "shape", shape: "rect", x: 0, y: 0, width: 20, height: 20 }], ports: [{ id: "outside", kind: "port", hostId: "s", anchor: { kind: "local", x: 21, y: 0 } }] })).toThrow(/Invalid port anchor/)
    expect(engine.dispatch({ type: "createPort", port: { id: "bad-index", kind: "port", hostId: "path", anchor: { kind: "vertex", index: 3 } } }).changed).toBe(false)
  })

  it("anchors ports to nodes, text, and tables and resolves attached edge geometry", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "node", kind: "node", x: 0, y: 0, width: 20, height: 10 }],
      texts: [{ id: "label", kind: "text", x: 40, y: 0, width: 30, height: 12, text: "x" }],
      tables: [{ id: "table", kind: "table", x: 90, y: 0, width: 40, height: 20, rowCount: 1, columnCount: 1 }],
      ports: [
        { id: "node-anchor", kind: "port", hostId: "node", anchor: { kind: "local", x: 20, y: 5 } },
        { id: "text-anchor", kind: "port", hostId: "label", anchor: { kind: "local", x: 30, y: 6 } },
        { id: "table-anchor", kind: "port", hostId: "table", anchor: { kind: "local", x: 40, y: 10 } },
      ],
      edges: [{ id: "wire", kind: "edge", source: { kind: "port", portId: "table-anchor" }, target: { kind: "port", portId: "node-anchor" } }],
    })
    expect(engine.getGeometrySnapshot("node-anchor")?.point).toEqual({ x: 20, y: 5 })
    expect(engine.getGeometrySnapshot("text-anchor")?.point).toEqual({ x: 70, y: 6 })
    expect(engine.getGeometrySnapshot("table-anchor")?.point).toEqual({ x: 130, y: 10 })
    expect(engine.getGeometrySnapshot("wire")?.path).toEqual([{ x: 130, y: 10 }, { x: 20, y: 5 }])
    expect(engine.dispatch({ type: "createPort", port: { id: "invalid", kind: "port", hostId: "table", anchor: { kind: "local", x: Number.NaN, y: 0 } } }).changed).toBe(false)
  })

  it("places ports on the topmost host and commits the exact preview as one undoable change", () => {
    const engine = createDiagramEngine({ shapes: [
      { id: "back", kind: "shape", shape: "rect", x: 0, y: 0, width: 100, height: 80 },
      { id: "front", kind: "shape", shape: "rect", x: 20, y: 10, width: 80, height: 60, metadata: { zIndex: 2 } },
    ] })
    const frames: Array<() => void> = []
    const interaction = createDiagramInteractionController(engine, { snap: { tolerancePx: 8 }, scheduleFrame: (callback) => frames.push(callback) })
    expect(interaction.beginPortCreation("p1", { id: 1, point: { x: 40, y: 30 } }, { metadata: { binding: { key: "pin.signal" } } })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 55, y: 35 } })
    frames.shift()?.()
    const preview = interaction.getSnapshot().portCreationPreview!
    expect(preview).toMatchObject({ id: "p1", hostId: "front", anchor: { kind: "local", x: 35, y: 25 }, point: { x: 55, y: 35 } })
    expect(preview.metadata).toEqual({ binding: { key: "pin.signal" } })
    const before = engine.serialize()
    const depth = engine.getDiagnostics().undoDepth
    interaction.pointerDown({ id: 1, point: { x: 55, y: 35 } })
    interaction.pointerUp({ id: 1, point: { x: 55, y: 35 } })
    expect(engine.getScene().entities.portsById.get("p1")).toMatchObject({ hostId: preview.hostId, anchor: preview.anchor })
    expect(engine.getScene().entities.portsById.get("p1")?.metadata).toEqual({ binding: { key: "pin.signal" } })
    expect(engine.getGeometrySnapshot("p1")?.point).toEqual(preview.point)
    expect(engine.getDiagnostics().undoDepth).toBe(depth + 1)
    expect(engine.serialize()).not.toEqual(before)
    expect(interaction.getSnapshot().tool).toBe("create-port")
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.portsById.has("p1")).toBe(false)
    engine.dispatch({ type: "redo" })
    expect(engine.getGeometrySnapshot("p1")?.point).toEqual(preview.point)
  })

  it("commits a clicked port placement through its begin and pointer-up events", () => {
    const engine = createDiagramEngine({ shapes: [{ id: "host", kind: "shape", shape: "rect", x: 0, y: 0, width: 100, height: 80 }] })
    const interaction = createDiagramInteractionController(engine)
    expect(interaction.beginPortCreation("placed-port", { id: 1, point: { x: 40, y: 30 } })).toBe(true)

    interaction.pointerUp({ id: 1, point: { x: 40, y: 30 } })

    expect(engine.getScene().entities.portsById.get("placed-port")).toMatchObject({ hostId: "host", anchor: { kind: "local", x: 40, y: 30 } })
  })

  it("snaps port placement to path vertices within screen tolerance and projects onto distant segments", () => {
    const engine = createDiagramEngine({
      shapes: [{ id: "path", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 0, points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }] }],
      viewport: { x: 0, y: 0, width: 200, height: 100, zoom: 2 },
    })
    const interaction = createDiagramInteractionController(engine, { snap: { tolerancePx: 6 } })
    expect(interaction.beginPortCreation("vertex-port", { id: 1, point: { x: 52, y: 2 } })).toBe(true)
    expect(interaction.getSnapshot().portCreationPreview).toMatchObject({ hostId: "path", anchor: { kind: "vertex", index: 1 }, point: { x: 50, y: 0 }, snapResult: { source: "endpoint", snapped: true } })
    interaction.cancel()
    expect(interaction.beginPortCreation("segment-port", { id: 2, point: { x: 70, y: 2 } })).toBe(true)
    expect(interaction.getSnapshot().portCreationPreview).toMatchObject({ hostId: "path", anchor: { kind: "local", x: 70, y: 0 }, point: { x: 70, y: 0 }, snapResult: { source: "nearest" } })
    interaction.pointerDown({ id: 2, point: { x: 70, y: 2 } })
    interaction.pointerUp({ id: 2, point: { x: 70, y: 2 } })
    expect(engine.getGeometrySnapshot("segment-port")?.point).toEqual({ x: 70, y: 0 })
  })

  it("resolves transformed local anchors identically in preview and committed state", () => {
    const engine = createDiagramEngine({
      shapes: [{ id: "rotated", kind: "shape", shape: "rect", x: 100, y: 100, width: 80, height: 40, rotation: 90, flipX: true }],
      viewport: { x: 50, y: 70, width: 300, height: 200, zoom: 0.5 },
    })
    const interaction = createDiagramInteractionController(engine, { viewportConstraints: { bounds: { x: 0, y: 0, width: 400, height: 300 }, margin: 20 } })
    expect(interaction.beginPortCreation("rotated-port", { id: 1, point: { x: 150, y: 140 } }, { hostId: "rotated" })).toBe(true)
    const preview = interaction.getSnapshot().portCreationPreview!
    expect(preview).toMatchObject({ hostId: "rotated", anchor: { kind: "local", x: 20, y: 10 }, point: { x: 150, y: 140 } })
    interaction.pointerDown({ id: 1, point: { x: 150, y: 140 } })
    interaction.pointerUp({ id: 1, point: { x: 150, y: 140 } })
    expect(engine.getGeometrySnapshot("rotated-port")?.point).toEqual(preview.point)
    expect(engine.getScene().entities.portsById.get("rotated-port")).toMatchObject({ anchor: preview.anchor })
  })

  it("cancels port previews on pointer cancellation, explicit cancellation, host removal, and tool changes", () => {
    const engine = createDiagramEngine({ shapes: [{ id: "s", kind: "shape", shape: "rect", x: 0, y: 0, width: 40, height: 40 }] })
    const interaction = createDiagramInteractionController(engine)
    const serialized = engine.serialize()
    const depth = engine.getDiagnostics().undoDepth
    interaction.beginPortCreation("cancelled", { id: 1, point: { x: 10, y: 10 } })
    interaction.pointerDown({ id: 1, point: { x: 10, y: 10 } })
    interaction.cancel()
    expect(engine.getScene().entities.portsById.has("cancelled")).toBe(false)
    expect(engine.serialize()).toEqual(serialized)
    interaction.beginPortCreation("cancelled-2", { id: 2, point: { x: 10, y: 10 } })
    interaction.cancel()
    expect(interaction.getSnapshot().portCreationPreview).toBeNull()
    expect(engine.serialize()).toEqual(serialized)
    expect(engine.getDiagnostics().undoDepth).toBe(depth)
    interaction.beginPortCreation("cancelled-3", { id: 3, point: { x: 10, y: 10 } })
    interaction.pointerDown({ id: 3, point: { x: 10, y: 10 } })
    engine.dispatch({ type: "deleteEntities", ids: ["s"] })
    interaction.pointerUp({ id: 3, point: { x: 10, y: 10 } })
    expect(engine.getScene().entities.portsById.has("cancelled-3")).toBe(false)
    expect(interaction.getSnapshot().portCreationPreview).toBeNull()
    interaction.beginPortCreation("cancelled-4", { id: 4, point: { x: 10, y: 10 } })
    interaction.setTool("select")
    expect(interaction.getSnapshot().portCreationPreview).toBeNull()
  })

  it("updates vertex port indexes on insertion and rejects removal of an anchored vertex", () => {
    const engine = createDiagramEngine({
      shapes: [{ id: "path", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 0, points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }] }],
      ports: [{ id: "middle", kind: "port", hostId: "path", anchor: { kind: "vertex", index: 1 } }],
    })
    const original = engine.getGeometrySnapshot("middle")?.point
    expect(engine.dispatch({ type: "insertPathVertex", id: "path", index: 1, point: { x: 25, y: 10 } }).changed).toBe(true)
    expect(engine.getScene().entities.portsById.get("middle")).toMatchObject({ anchor: { kind: "vertex", index: 2 } })
    expect(engine.getGeometrySnapshot("middle")?.point).toEqual(original)
    expect(engine.dispatch({ type: "removePathVertex", id: "path", index: 2 }).changed).toBe(false)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.portsById.get("middle")).toMatchObject({ anchor: { kind: "vertex", index: 1 } })
    expect(engine.getGeometrySnapshot("middle")?.point).toEqual(original)
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.portsById.get("middle")).toMatchObject({ anchor: { kind: "vertex", index: 2 } })
  })

  it("keeps anchored edge ports attached through host move, resize, rotation, flip, and undo", () => {
    const engine = createDiagramEngine({
      shapes: [{ id: "contact", kind: "shape", shape: "rect", x: 10, y: 20, width: 80, height: 40 }],
      ports: [{ id: "terminal", kind: "port", hostId: "contact", anchor: { kind: "local", x: 80, y: 20 } }],
      edges: [{ id: "wire", kind: "edge", source: { kind: "port", portId: "terminal" }, target: { kind: "point", point: { x: 160, y: 40 } } }],
    })
    const frames: Array<() => void> = []
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => frames.push(callback) })
    expect(interaction.beginResizeHandle("contact", "se", { id: 1, point: { x: 90, y: 60 } })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 110, y: 70 } })
    frames.shift()?.()
    const preview = interaction.getPreviewGeometry("terminal")?.point
    expect(preview).toEqual({ x: 110, y: 45 })
    interaction.pointerUp({ id: 1, point: { x: 110, y: 70 } })
    expect(engine.getGeometrySnapshot("terminal")?.point).toEqual(preview)
    expect(engine.getGeometrySnapshot("wire")?.path?.[0]).toEqual(preview)
    engine.dispatch({ type: "moveEntities", ids: ["contact"], delta: { x: 5, y: 7 } })
    expect(engine.getGeometrySnapshot("wire")?.path?.[0]).toEqual({ x: 115, y: 52 })
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "contact", rotation: 90 }] })
    const rotatedPoint = engine.getGeometrySnapshot("terminal")?.point
    expect(engine.getGeometrySnapshot("wire")?.path?.[0]).toEqual(rotatedPoint)
    engine.dispatch({ type: "flipEntities", ids: ["contact"], axis: "horizontal" })
    const flippedPoint = engine.getGeometrySnapshot("terminal")?.point
    expect(engine.getGeometrySnapshot("wire")?.path?.[0]).toEqual(flippedPoint)
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("terminal")?.point).toEqual(rotatedPoint)
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("terminal")?.point).toEqual({ x: 115, y: 52 })
  })

  it("requires explicit atomic remaps for group-host ports and preserves their identity through paste and history", () => {
    const engine = createDiagramEngine({
      shapes: [
        { id: "a", kind: "shape", shape: "rect", x: 0, y: 0, width: 20, height: 20 },
        { id: "b", kind: "shape", shape: "rect", x: 40, y: 0, width: 20, height: 20 },
      ],
      groups: [{ id: "g", kind: "group", childIds: ["a", "b"] }],
      ports: [{ id: "gp", kind: "port", hostId: "g", anchor: { kind: "local", x: 20, y: 10 } }],
      edges: [{ id: "wire", kind: "edge", source: { kind: "port", portId: "gp" }, target: { kind: "point", point: { x: 100, y: 10 } } }],
    })
    const history = engine.getDiagnostics().undoDepth
    expect(engine.dispatch({ type: "ungroupEntities", ids: ["g"] }).changed).toBe(false)
    expect(engine.getDiagnostics().undoDepth).toBe(history)
    expect(engine.dispatch({ type: "ungroupEntities", ids: ["g"], portRemaps: { gp: { hostId: "a", anchor: { kind: "local", x: 20, y: 10 } } } }).changed).toBe(true)
    expect(engine.getScene().entities.portsById.get("gp")).toMatchObject({ hostId: "a", anchor: { kind: "local", x: 20, y: 10 } })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.portsById.get("gp")).toMatchObject({ hostId: "g", anchor: { kind: "local", x: 20, y: 10 } })
    const restored = createDiagramEngine(deserializeDiagramDocument(engine.serializeDocument()))
    expect(restored.getGeometrySnapshot("wire")?.path?.[0]).toEqual(engine.getGeometrySnapshot("gp")?.point)
    engine.dispatch({ type: "setSelection", selection: { ids: ["g"], primaryId: "g" } })
    const clipboard = engine.exportSelection()
    engine.importClipboard(clipboard)
    const pastedPort = [...engine.getScene().entities.portsById.values()].find((port) => port.id !== "gp")!
    const pastedWire = [...engine.getScene().entities.edgesById.values()].find((edge) => edge.id !== "wire")!
    expect(pastedPort.id).not.toBe("gp")
    expect("hostId" in pastedPort && pastedPort.hostId).not.toBe("g")
    expect(pastedWire.source).toEqual({ kind: "port", portId: pastedPort.id })
    expect(engine.getGeometrySnapshot(pastedWire.id)?.path?.[0]).toEqual(engine.getGeometrySnapshot(pastedPort.id)?.point)
  })

  it("round-trips versioned diagram content independently from view state", () => {
    const engine = createDiagramEngine(scene)
    const document = engine.serializeDocument({ includeView: false })
    expect(document).toMatchObject({ format: "affino-diagram", version: 1 })
    expect(document.view).toBeUndefined()
    const restored = createDiagramEngine(deserializeDiagramDocument(document))
    expect(restored.serialize()).toMatchObject({
      nodes: scene.nodes,
      edges: scene.edges,
      ports: scene.ports,
      texts: scene.texts,
      shapes: scene.shapes,
    })
    expect(() => deserializeDiagramDocument({ ...document, version: 2 } as never)).toThrow(/Unsupported/)
  })

  it("runs the public headless graph editing workflow through document reload", () => {
    const engine = createDiagramEngine()
    const batch = engine.dispatchBatch([
      { type: "createNode", node: { id: "a", kind: "node", x: 0, y: 0, width: 30, height: 30 } },
      { type: "createPort", port: { id: "ap", kind: "port", nodeId: "a", x: 30, y: 15 } },
      { type: "createNode", node: { id: "b", kind: "node", x: 100, y: 0, width: 30, height: 30 } },
      { type: "createPort", port: { id: "bp", kind: "port", nodeId: "b", x: 0, y: 15 } },
      { type: "createEdge", edge: { id: "ab", kind: "edge", source: { kind: "port", portId: "ap" }, target: { kind: "port", portId: "bp" }, points: [{ x: 65, y: 15 }] } },
    ])
    expect(batch.ok).toBe(true)
    engine.dispatch({ type: "moveNode", id: "a", delta: { x: 10, y: 5 } })
    engine.dispatch({ type: "reconnectEdgeEndpoint", id: "ab", endpoint: "target", connection: { kind: "point", point: { x: 160, y: 40 } } })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.get("ab")?.target).toEqual({ kind: "port", portId: "bp" })
    engine.dispatch({ type: "redo" })
    engine.dispatch({ type: "deleteEntities", ids: ["b"] })
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "redo" })
    engine.dispatch({ type: "undo" })
    const restored = createDiagramEngine(deserializeDiagramDocument(engine.serializeDocument()))
    expect(restored.getScene().entities.nodesById.has("a")).toBe(true)
    expect(restored.getScene().entities.edgesById.get("ab")?.points).toEqual([{ x: 65, y: 15 }])
    expect(restored.getScene().entities.portsById.has("bp")).toBe(true)
  })

  it("keeps fit idempotent when ResizeObserver reports CSS pixels", () => {
    const engine = createDiagramEngine({ viewport: { x: 0, y: 0, width: 1000, height: 600, zoom: 1 } })
    engine.fitBounds({ x: 0, y: 0, width: 400, height: 200 }, 0)
    const fitted = engine.getScene().viewport
    engine.dispatch({ type: "setViewport", viewport: { width: fitted.width, height: fitted.height } })
    engine.fitBounds({ x: 0, y: 0, width: 400, height: 200 }, 0)
    expect(engine.getScene().viewport).toEqual(fitted)
  })

  it("round-trips screen/world coordinates and preserves the zoom focus", () => {
    const viewport = { x: -20, y: 30, width: 400, height: 240, zoom: 2.5 }
    const world = { x: 42, y: 71 }
    expect(worldToScreen(viewport, screenToWorld(viewport, { x: 155, y: 90 }))).toEqual({ x: 155, y: 90 })
    const zoomed = zoomViewportAt(viewport, 1, { x: 155, y: 90 })
    expect(screenToWorld(zoomed, { x: 155, y: 90 })).toEqual(screenToWorld(viewport, { x: 155, y: 90 }))
    expect(worldToScreen(viewport, world)).toEqual({ x: 155, y: 102.5 })
  })

  it("clamps viewport to all world bounds, keeps zoom results bounded, and centers oversized views", () => {
    const constraints = { bounds: { x: 10, y: 20, width: 100, height: 80 }, margin: 5 }
    const base = { x: 50, y: 50, width: 40, height: 30, zoom: 1 }
    expect(clampViewportToBounds({ ...base, x: -500 }, constraints).x).toBe(5)
    expect(clampViewportToBounds({ ...base, x: 500 }, constraints).x).toBe(75)
    expect(clampViewportToBounds({ ...base, y: -500 }, constraints).y).toBe(15)
    expect(clampViewportToBounds({ ...base, y: 500 }, constraints).y).toBe(75)
    const zoomed = zoomViewportAt({ ...base, x: 500, y: 500 }, 2, { x: 0, y: 0 })
    expect(clampViewportToBounds(zoomed, constraints)).toMatchObject({ x: 75, y: 75, zoom: 2 })
    expect(clampViewportToBounds({ ...base, width: 200, height: 180 }, constraints)).toMatchObject({ x: -40, y: -30 })
  })

  it("uses the same bounded pan delta for preview and viewport commit", () => {
    const constraints = { bounds: { x: 0, y: 0, width: 100, height: 80 }, margin: 10 }
    const runPan = (pointerDelta: DiagramPoint, expected: DiagramPoint) => {
      const callbacks: Array<() => void> = []
      const engine = createDiagramEngine({ viewport: { x: 0, y: 0, width: 40, height: 30, zoom: 1 } })
      const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), viewportConstraints: constraints })
      controller.setTool("pan")
      controller.pointerDown({ id: 1, point: { x: 0, y: 0 } })
      controller.pointerMove({ id: 1, point: pointerDelta })
      callbacks.shift()?.()
      const previewDelta = controller.getSnapshot().previewDelta!
      const current = engine.getScene().viewport
      expect({ x: current.x - previewDelta.x, y: current.y - previewDelta.y }).toEqual(expected)
      controller.pointerUp({ id: 1, point: pointerDelta })
      expect(engine.getScene().viewport).toMatchObject(expected)
    }
    runPan({ x: 100, y: 100 }, { x: -10, y: -10 })
    runPan({ x: -100, y: -100 }, { x: 70, y: 60 })
  })

  it("keeps viewport updates out of undo history and preserves the redo branch", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "n", kind: "node", x: 0, y: 0, width: 20, height: 20 }],
      viewport: { x: 0, y: 0, width: 200, height: 100, zoom: 1 },
    })
    engine.dispatch({ type: "moveNode", id: "n", delta: { x: 12, y: 4 }, historyKey: "move:n" })
    engine.dispatch({ type: "moveNode", id: "n", delta: { x: 8, y: 6 }, historyKey: "move:n" })
    expect(engine.getDiagnostics().undoDepth).toBe(1)

    engine.dispatch({ type: "setViewport", viewport: { x: 10 } })
    engine.dispatch({ type: "setViewport", viewport: { x: 20, zoom: 2 } })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n")).toMatchObject({ x: 0, y: 0 })
    expect(engine.getScene().viewport).toMatchObject({ x: 20, zoom: 2 })

    const undoDepth = engine.getDiagnostics().undoDepth
    const redoDepth = engine.getDiagnostics().redoDepth
    engine.dispatch({ type: "setViewport", viewport: { x: 35, zoom: 1.5 } })
    engine.dispatch({ type: "setViewport", viewport: { y: 15 } })
    expect(engine.getDiagnostics()).toMatchObject({ undoDepth, redoDepth })
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.nodesById.get("n")).toMatchObject({ x: 20, y: 10 })
    expect(engine.getScene().viewport).toMatchObject({ x: 35, y: 15, zoom: 1.5 })
    expect(engine.serialize().viewport).toMatchObject({ x: 35, y: 15, zoom: 1.5 })
  })

  it("keeps pan and fit operations out of undo and redo history", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "n", kind: "node", x: 20, y: 30, width: 40, height: 20 }],
      viewport: { x: 0, y: 0, width: 200, height: 100, zoom: 1 },
    })
    engine.dispatch({ type: "moveNode", id: "n", delta: { x: 10, y: 0 } })
    engine.dispatch({ type: "undo" })
    expect(engine.canRedo()).toBe(true)
    const depths = { undoDepth: engine.getDiagnostics().undoDepth, redoDepth: engine.getDiagnostics().redoDepth }

    const controller = createDiagramInteractionController(engine)
    controller.setTool("pan")
    controller.pointerDown({ id: 1, point: { x: 0, y: 0 } })
    controller.pointerMove({ id: 1, point: { x: 25, y: 10 } })
    controller.pointerUp({ id: 1, point: { x: 25, y: 10 } })
    engine.fitBounds({ x: 0, y: 0, width: 100, height: 80 })
    engine.dispatch({ type: "setSelection", selection: { ids: ["n"], primaryId: "n" } })
    engine.fitSelection()
    engine.fitScene()

    expect(engine.getDiagnostics()).toMatchObject(depths)
    expect(engine.canRedo()).toBe(true)
    const viewport = engine.getScene().viewport
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.nodesById.get("n")?.x).toBe(30)
    expect(engine.getScene().viewport).toEqual(viewport)
  })

  it("keeps viewport commands in mixed batches out of the document history patch", () => {
    const engine = createDiagramEngine({ nodes: [{ id: "n", kind: "node", x: 0, y: 0, width: 20, height: 20 }] })
    engine.dispatch({ type: "moveNode", id: "n", delta: { x: 10, y: 0 } })
    engine.dispatch({ type: "undo" })

    const batch = engine.dispatchBatch([
      { type: "setViewport", viewport: { x: 45, zoom: 1.25 } },
      { type: "moveNode", id: "n", delta: { x: 5, y: 0 } },
    ])
    expect(batch.ok).toBe(true)
    expect(engine.getDiagnostics()).toMatchObject({ undoDepth: 1, redoDepth: 0 })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n")?.x).toBe(0)
    expect(engine.getScene().viewport).toMatchObject({ x: 45, zoom: 1.25 })
  })

  it("preserves CSS size when fitting at common zoom levels", () => {
    for (const zoom of [0.25, 1, 2.5]) {
      const engine = createDiagramEngine({ viewport: { x: 0, y: 0, width: 1000, height: 600, zoom } })
      engine.fitBounds({ x: 0, y: 0, width: 400, height: 200 }, 0)
      const viewport = engine.getScene().viewport
      expect(viewport.width * viewport.zoom).toBeCloseTo(1000 * zoom)
      expect(viewport.height * viewport.zoom).toBeCloseTo(600 * zoom)
    }
  })

  it("never produces non-finite fit values for empty or degenerate bounds", () => {
    const engine = createDiagramEngine({ viewport: { x: 0, y: 0, width: 1000, height: 600, zoom: 1 } })
    engine.fitBounds({ x: 10, y: 20, width: 0, height: 0 }, 0)
    expect(Object.values(engine.getScene().viewport).every(Number.isFinite)).toBe(true)
    engine.fitBounds({ x: 10, y: 20, width: Number.NaN, height: Number.POSITIVE_INFINITY }, 0)
    expect(Object.values(engine.getScene().viewport).every(Number.isFinite)).toBe(true)
  })

  it("creates immutable snapshots and roundtrips serialization", () => {
    const engine = createDiagramEngine(scene)
    const snapshot = engine.getScene()

    expect(snapshot.entities.nodesById.get("n1")?.x).toBe(0)
    expect(Object.isFrozen(snapshot.order.nodeIds)).toBe(true)
    expect(() => {
      ;(snapshot.entities.nodesById as Map<string, unknown>).set("mutated", {})
    }).toThrow(TypeError)
    expect(() => {
      ;(snapshot.entities.nodesById.get("n1") as { x: number }).x = 999
    }).toThrow(TypeError)

    const roundtrip = createDiagramEngine(deserializeScene(serializeScene(snapshot))).serialize()

    expect(roundtrip.nodes.map((node) => node.id)).toEqual(["n1", "n2"])
    expect(roundtrip.edges.map((edge) => edge.id)).toEqual(["e1"])
  })

  it("shares unchanged entity snapshots across publications", () => {
    const engine = createDiagramEngine(scene)
    const before = engine.getScene()

    engine.dispatch({ type: "moveNode", id: "n1", delta: { x: 10, y: 5 } })

    const after = engine.getScene()
    expect(after.entities.nodesById.get("n1")).not.toBe(before.entities.nodesById.get("n1"))
    expect(after.entities.nodesById.get("n2")).toBe(before.entities.nodesById.get("n2"))
    expect(after.entities.edgesById).toBe(before.entities.edgesById)
    expect(after.entities.edgesById.get("e1")).toBe(before.entities.edgesById.get("e1"))
  })

  it("keeps caller-held snapshots valid across delete, undo, and replacement", () => {
    const engine = createDiagramEngine(scene)
    const before = engine.getScene()

    engine.dispatch({ type: "setSelection", selection: { ids: ["n1"], primaryId: "n1" } })
    engine.dispatch({ type: "deleteSelection" })
    expect(engine.getScene().entities.nodesById.has("n1")).toBe(false)
    expect(before.entities.nodesById.get("n1")?.x).toBe(0)
    expect(before.entities.edgesById.get("e1")?.source).toEqual({ kind: "port", portId: "p1" })

    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(0)
    expect(before.entities.nodesById.get("n1")?.x).toBe(0)

    engine.transact(() => ({ nodes: [{ id: "replacement", kind: "node", x: 90, y: 10, width: 20, height: 20 }] }))
    expect(engine.getScene().entities.nodesById.has("replacement")).toBe(true)
    expect(before.entities.nodesById.has("replacement")).toBe(false)
    expect(before.entities.nodesById.get("n1")?.x).toBe(0)
  })

  it("owns input entities and invalidates an empty replacement", () => {
    const input = { id: "n1", kind: "node" as const, x: 0, y: 0, width: 20, height: 20 }
    const engine = createDiagramEngine({ nodes: [input] })
    input.x = 500
    engine.dispatch({ type: "setViewport", viewport: { x: 10 } })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(0)

    const revision = engine.getScene().revision
    const result = engine.transact(() => ({ nodes: [] }))
    expect(result.changed).toBe(true)
    expect(engine.getScene().revision).toBe(revision + 1)
    expect(engine.queryEntities()).toEqual([])
  })

  it("publishes viewport updates without making them undoable and rejects locked text edits", () => {
    const engine = createDiagramEngine({
      texts: [{ id: "locked-text", kind: "text", x: 0, y: 0, text: "before", metadata: { locked: true } }],
    })
    const states: boolean[] = []
    engine.subscribe(() => states.push(engine.canUndo()))
    engine.dispatch({ type: "editText", id: "locked-text", text: "after" })
    expect(engine.getScene().entities.textsById.get("locked-text")?.text).toBe("before")

    engine.dispatch({ type: "setViewport", viewport: { x: 1 } })
    expect(states.at(-1)).toBe(false)
  })

  it("tracks changed ids and invalidates only dependent geometry", () => {
    const engine = createDiagramEngine(scene)
    engine.queryVisible({ x: -10, y: -10, width: 500, height: 200 })
    const readsBefore = engine.getGeometryReadCount()
    const n2Version = engine.getEntityVersion("n2")

    engine.dispatch({ type: "moveNode", id: "n1", delta: { x: 10, y: 5 } })

    expect(engine.getLastChange().changedIds).toEqual(new Set(["n1"]))
    expect(engine.getLastChange().invalidatedIds).toEqual(new Set(["n1", "p1", "e1"]))
    expect(() => {
      ;(engine.getLastChange().changedIds as Set<string>).add("mutated")
    }).toThrow(TypeError)
    expect(engine.getLastChange().changedIds).toEqual(new Set(["n1"]))
    expect(engine.getEntityVersion("n2")).toBe(n2Version)

    engine.queryVisible({ x: -10, y: -10, width: 500, height: 200 })
    expect(engine.getGeometryReadCount() - readsBefore).toBe(3)
  })

  it("matches indexed visibility and nearest-port queries with brute force", () => {
    const engine = createDiagramEngine(scene)
    const bounds = { x: -5, y: -5, width: 180, height: 160 }

    expect(engine.queryVisible(bounds)).toEqual(engine.queryVisibleBruteForce(bounds))
    expect(engine.nearestPort({ x: 102, y: 30 }, 12)).toEqual(engine.nearestPortBruteForce({ x: 102, y: 30 }, 12))
  })

  it("keeps indexed geometry equivalent to the brute-force oracle across mutations", () => {
    const engine = createDiagramEngine(scene)
    const bounds = [
      { x: -20, y: -20, width: 220, height: 180 },
      { x: 120, y: -20, width: 240, height: 180 },
      { x: -1_000, y: -1_000, width: 2_000, height: 2_000 },
    ]
    const points = [
      { point: { x: 50, y: 70 }, radius: 16 },
      { point: { x: 290, y: 30 }, radius: 24 },
      { point: { x: 1_000, y: 1_000 }, radius: 8 },
    ]
    const assertOracle = () => {
      for (const queryBounds of bounds) {
        expect(engine.queryVisible(queryBounds)).toEqual(engine.queryVisibleBruteForce(queryBounds))
      }
      for (const query of points) {
        expect(engine.nearestPort(query.point, query.radius)).toEqual(
          engine.nearestPortBruteForce(query.point, query.radius),
        )
      }
    }

    assertOracle()
    engine.dispatch({ type: "moveNode", id: "n1", delta: { x: 34, y: 18 } })
    assertOracle()
    engine.dispatch({ type: "resizeEntities", entries: [{ id: "n2", width: 140, height: 84 }] })
    assertOracle()
    engine.dispatch({ type: "insertEdgeWaypoint", id: "e1", index: 0, point: { x: 160, y: 120 } })
    assertOracle()
    engine.dispatch({ type: "setSelection", selection: { ids: ["n1"], primaryId: "n1" } })
    engine.dispatch({ type: "deleteSelection" })
    assertOracle()
    engine.dispatch({ type: "undo" })
    assertOracle()
  })

  it("falls back to bounded scanning for huge visibility bounds", () => {
    const engine = createDiagramEngine(scene)
    expect(engine.queryVisible({ x: -1e12, y: -1e12, width: 2e12, height: 2e12 })).toEqual(
      engine.queryVisibleBruteForce({ x: -1e12, y: -1e12, width: 2e12, height: 2e12 }),
    )
  })

  it("queries entities by kind, bounds, text, metadata, ports, and limit", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "n1", kind: "node", x: 0, y: 0, width: 100, height: 60, portIds: ["p1"], metadata: { label: "Bay Alpha", tags: ["primary", "switchgear"], status: "energized" } },
        { id: "n2", kind: "node", x: 260, y: 0, width: 100, height: 60, metadata: { label: "Bay Beta", status: "offline" } },
      ],
      ports: [{ id: "p1", kind: "port", nodeId: "n1", x: 100, y: 30 }],
      texts: [{ id: "t1", kind: "text", x: 10, y: 84, width: 80, height: 20, text: "Alpha label" }],
      shapes: [{ id: "s1", kind: "shape", shape: "rect", x: 20, y: 140, width: 40, height: 30, metadata: { status: "energized" } }],
    })

    expect(engine.queryEntities({ kinds: ["node"], text: "alpha" })).toEqual(["n1"])
    expect(engine.queryEntities({ text: "alpha" })).toEqual(["n1", "t1"])
    expect(engine.queryEntities({ metadata: { status: "energized" } })).toEqual(["s1", "n1"])
    expect(engine.queryEntities({ metadata: { tags: "primary" } })).toEqual(["n1"])
    expect(engine.queryEntities({ bounds: { x: -1, y: -1, width: 120, height: 90 }, boundsMode: "contains" })).toEqual(["n1"])
    expect(engine.queryEntities({ kinds: ["port"] })).toEqual(["p1"])
    expect(engine.queryEntities({ limit: 0 })).toEqual([])
    expect(engine.queryEntities({ includePorts: true, limit: 2 })).toHaveLength(2)
    expect(engine.getDiagnostics().entityQueryCount).toBe(8)
  })

  it("hit-tests topmost text and precise edge paths", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "n1", kind: "node", x: 0, y: 0, width: 100, height: 80 }],
      texts: [{ id: "t1", kind: "text", x: 10, y: 10, width: 60, height: 20, text: "Top" }],
      edges: [{ id: "e1", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 300, y: 300 } } }],
    })

    engine.dispatch({ type: "bringToFront", ids: ["t1"] })

    expect(engine.hitTest({ x: 20, y: 18 }, { radius: 2 })?.id).toBe("t1")
    expect(engine.hitTest({ x: 20, y: 280 }, { radius: 2 })?.id).not.toBe("e1")
    expect(engine.hitTest({ x: 150, y: 151 }, { radius: 2 })?.id).toBe("e1")
  })

  it("uses rotated geometry for bounds, ports, hit testing, and capabilities", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "n1", kind: "node", x: 0, y: 0, width: 100, height: 40, rotation: 90, portIds: ["p1"] }],
      ports: [{ id: "p1", kind: "port", nodeId: "n1", x: 100, y: 20 }],
      texts: [{ id: "t1", kind: "text", x: 10, y: 10, width: 30, height: 12, text: "T", metadata: { readOnly: true } }],
    })

    const geometry = engine.getGeometrySnapshot("n1")
    expect(geometry?.rotation).toBe(90)
    expect(geometry?.bounds.width).toBeCloseTo(40)
    expect(geometry?.bounds.height).toBeCloseTo(100)
    expect(engine.getGeometrySnapshot("p1")?.point).toEqual({ x: 50, y: 70 })
    expect(engine.hitTest({ x: 50, y: 70 }, { radius: 1 })?.id).toBe("p1")
    expect(engine.hitTest({ x: 0, y: 0 }, { radius: 1 })?.id).not.toBe("n1")
    expect(engine.queryVisible({ x: 25, y: -30, width: 50, height: 100 })).toContain("n1")

    expect(engine.canRotate(["n1"])).toBe(true)
    expect(engine.canResize(["t1"])).toBe(false)
    expect(engine.canAlign(["n1", "t1"])).toBe(false)
    expect(engine.canEditText("t1")).toBe(false)
    expect(engine.canPaste({ nodes: [], edges: [], texts: [], shapes: [], ports: [], selection: { ids: [], primaryId: null }, viewport: { x: 0, y: 0, width: 1, height: 1, zoom: 1 } })).toBe(false)
  })

  it("supports command undo and redo without full snapshot replacement", () => {
    const engine = createDiagramEngine(scene)

    engine.dispatch({ type: "moveNode", id: "n1", delta: { x: 20, y: 0 } })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(20)

    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(0)

    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(20)
  })

  it("undoes and redoes entity metadata in order with movement and serialization", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "switchgear", kind: "node", x: 0, y: 0, width: 100, height: 60, metadata: { type: "LV" } }],
    })
    const switchgear = () => engine.getScene().entities.nodesById.get("switchgear")!

    engine.dispatch({ type: "moveNode", id: "switchgear", delta: { x: 24, y: 0 } })
    engine.dispatch({ type: "setEntityMetadata", id: "switchgear", metadata: { type: "SLD" } })
    expect(switchgear().metadata?.type).toBe("SLD")
    expect(engine.serialize().nodes[0]?.metadata?.type).toBe("SLD")

    engine.dispatch({ type: "undo" })
    expect(switchgear().metadata?.type).toBe("LV")
    expect(switchgear().x).toBe(24)
    expect(engine.serialize().nodes[0]?.metadata?.type).toBe("LV")

    engine.dispatch({ type: "undo" })
    expect(switchgear().x).toBe(0)
    engine.dispatch({ type: "redo" })
    expect(switchgear().x).toBe(24)
    expect(switchgear().metadata?.type).toBe("LV")
    engine.dispatch({ type: "redo" })
    expect(switchgear().metadata?.type).toBe("SLD")
    expect(engine.serialize().nodes[0]).toMatchObject({ x: 24, metadata: { type: "SLD" } })
  })

  it("groups metadata updates and counts them toward the history limit", () => {
    const grouped = createDiagramEngine({
      nodes: [{ id: "switchgear", kind: "node", x: 0, y: 0, width: 100, height: 60, metadata: { type: "LV" } }],
    })
    grouped.dispatch({ type: "setEntityMetadata", id: "switchgear", metadata: { type: "MV" }, historyKey: "type:switchgear" })
    grouped.dispatch({ type: "setEntityMetadata", id: "switchgear", metadata: { type: "SLD" }, historyKey: "type:switchgear" })
    expect(grouped.getDiagnostics().undoDepth).toBe(1)
    grouped.dispatch({ type: "undo" })
    expect(grouped.getScene().entities.nodesById.get("switchgear")?.metadata?.type).toBe("LV")
    grouped.dispatch({ type: "redo" })
    expect(grouped.getScene().entities.nodesById.get("switchgear")?.metadata?.type).toBe("SLD")

    const bounded = createDiagramEngine({
      nodes: [{ id: "switchgear", kind: "node", x: 0, y: 0, width: 100, height: 60, metadata: { type: "LV" } }],
    }, { history: { maxEntries: 1 } })
    bounded.dispatch({ type: "moveNode", id: "switchgear", delta: { x: 10, y: 0 } })
    bounded.dispatch({ type: "setEntityMetadata", id: "switchgear", metadata: { type: "SLD" } })
    expect(bounded.getDiagnostics().undoDepth).toBe(1)
    bounded.dispatch({ type: "undo" })
    expect(bounded.getScene().entities.nodesById.get("switchgear")).toMatchObject({ x: 10, metadata: { type: "LV" } })
    expect(bounded.dispatch({ type: "undo" }).changed).toBe(false)
  })

  it("updates multiple entity metadata values as one undoable patch", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "n1", kind: "node", x: 0, y: 0, width: 20, height: 20, metadata: { keep: true, edgeWidth: 1 } }],
      edges: [{ id: "e1", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 20, y: 0 } }, metadata: { edgeStyle: "solid" } }],
    })
    engine.dispatch({ type: "moveNode", id: "n1", delta: { x: 4, y: 0 } })
    const untouched = engine.getScene().entities.nodesById.get("n1")

    engine.dispatch({ type: "updateEntities", updates: [
      { id: "n1", metadata: { edgeWidth: 3 } },
      { id: "e1", metadata: { edgeStyle: "dashed" } },
    ] })
    expect(engine.getDiagnostics().undoDepth).toBe(2)
    expect(engine.getScene().entities.nodesById.get("n1")?.metadata).toEqual({ keep: true, edgeWidth: 3 })
    expect(engine.getScene().entities.edgesById.get("e1")?.metadata).toEqual({ edgeStyle: "dashed" })
    expect(engine.getScene().entities.nodesById.get("n1")).not.toBe(untouched)
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(4)

    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.metadata).toEqual({ keep: true, edgeWidth: 1 })
    expect(engine.getScene().entities.edgesById.get("e1")?.metadata?.edgeStyle).toBe("solid")
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(0)
    engine.dispatch({ type: "redo" })
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.metadata?.edgeWidth).toBe(3)
  })

  it("treats empty, unchanged, and unknown entity updates as no-ops", () => {
    const engine = createDiagramEngine({ nodes: [{ id: "n1", kind: "node", x: 0, y: 0, width: 20, height: 20, metadata: { keep: true } }] })
    engine.dispatch({ type: "moveNode", id: "n1", delta: { x: 1, y: 0 } })
    const depth = engine.getDiagnostics().undoDepth
    expect(engine.dispatch({ type: "updateEntities", updates: [] }).changed).toBe(false)
    expect(engine.dispatch({ type: "updateEntities", updates: [{ id: "missing", metadata: { a: 1 } }] }).changed).toBe(false)
    expect(engine.dispatch({ type: "updateEntities", updates: [{ id: "n1", metadata: { keep: true } }] }).changed).toBe(false)
    expect(engine.getDiagnostics().undoDepth).toBe(depth)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(0)
  })

  it("deletes and restores selected entities", () => {
    const engine = createDiagramEngine(scene)

    engine.dispatch({ type: "setSelection", selection: { ids: ["n1"], primaryId: "n1" } })
    engine.dispatch({ type: "deleteSelection" })
    expect(engine.getScene().entities.nodesById.has("n1")).toBe(false)
    expect(engine.getScene().entities.portsById.has("p1")).toBe(false)
    expect(engine.getScene().entities.edgesById.has("e1")).toBe(false)

    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(0)
    expect(engine.getScene().entities.portsById.get("p1")?.nodeId).toBe("n1")
    expect(engine.getScene().entities.edgesById.get("e1")?.id).toBe("e1")
  })

  it("supports repeated undo and redo for adjacent history groups", () => {
    const engine = createDiagramEngine(scene)

    engine.dispatch({ type: "moveNode", id: "n1", delta: { x: 10, y: 0 }, historyKey: "drag:n1" })
    engine.dispatch({ type: "moveNode", id: "n1", delta: { x: 5, y: 0 }, historyKey: "drag:n1" })
    engine.dispatch({ type: "moveNode", id: "n2", delta: { x: 20, y: 0 } })

    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(15)
    expect(engine.getScene().entities.nodesById.get("n2")?.x).toBe(280)

    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(15)
    expect(engine.getScene().entities.nodesById.get("n2")?.x).toBe(260)

    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(0)

    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(15)
  })

  it("evicts oldest entries when bounded history is configured", () => {
    const engine = createDiagramEngine(scene, { history: { maxEntries: 2 } })

    engine.dispatch({ type: "moveNode", id: "n1", delta: { x: 10, y: 0 } })
    engine.dispatch({ type: "moveNode", id: "n2", delta: { x: 20, y: 0 } })
    engine.dispatch({ type: "moveNode", id: "n1", delta: { x: 30, y: 0 } })

    expect(engine.getDiagnostics().undoDepth).toBe(2)
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(10)
    expect(engine.getScene().entities.nodesById.get("n2")?.x).toBe(260)
    expect(engine.dispatch({ type: "undo" }).changed).toBe(false)
  })

  it("rejects invalid bounded history options", () => {
    expect(() => createDiagramEngine(scene, { history: { maxEntries: -1 } })).toThrow(
      "history.maxEntries must be a non-negative integer",
    )
    expect(() => createDiagramEngine(scene, { history: { maxEntries: 1.5 } })).toThrow(
      "history.maxEntries must be a non-negative integer",
    )
  })

  it("coalesces long gesture histories without nested patch chains", () => {
    const engine = createDiagramEngine(scene)
    for (let index = 0; index < 1000; index += 1) {
      engine.dispatch({ type: "moveNode", id: "n1", delta: { x: 1, y: 0 }, historyKey: "drag:n1" })
    }

    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(1000)
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(0)
  })

  it("keeps drag previews transient and commits one history entry", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine(scene)
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), snap: { enabled: false } })

    controller.pointerDown({ id: 1, point: { x: 10, y: 10 } })
    controller.pointerMove({ id: 1, point: { x: 15, y: 10 } })
    controller.pointerMove({ id: 1, point: { x: 25, y: 20 } })

    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(0)
    expect(callbacks).toHaveLength(1)
    callbacks[0]!()
    expect(controller.getSnapshot().previewDelta).toEqual({ x: 15, y: 10 })
    expect(controller.getPreviewGeometry("n1")?.bounds).toMatchObject({ x: 15, y: 10 })

    controller.pointerUp({ id: 1, point: { x: 25, y: 20 } })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(15)
    expect(controller.getCommitCount()).toBe(1)

    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(0)
  })

  it("locks Shift-drag movement to the dominant axis for nodes, shapes, text, and edges", () => {
    const scenarios = [
      { id: "node", point: { x: 10, y: 10 }, scene: { nodes: [{ id: "node", kind: "node" as const, x: 0, y: 0, width: 20, height: 20 }] } },
      { id: "shape", point: { x: 40, y: 10 }, scene: { shapes: [{ id: "shape", kind: "shape" as const, shape: "rect" as const, x: 30, y: 0, width: 20, height: 20 }] } },
      { id: "text", point: { x: 61, y: 5 }, scene: { texts: [{ id: "text", kind: "text" as const, x: 60, y: 0, text: "Label" }] } },
      { id: "edge", point: { x: 120, y: 10 }, scene: { edges: [{ id: "edge", kind: "edge" as const, source: { kind: "point" as const, point: { x: 100, y: 10 } }, target: { kind: "point" as const, point: { x: 140, y: 10 } }, points: [{ x: 120, y: 10 }] }] } },
    ]

    for (const scenario of scenarios) {
      for (const axis of ["x", "y"] as const) {
        const callbacks: Array<() => void> = []
        const engine = createDiagramEngine(scenario.scene)
        engine.dispatch({ type: "setSelection", selection: { ids: [scenario.id], primaryId: scenario.id } })
        const original = engine.getGeometrySnapshot(scenario.id)!.bounds
        const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), snap: { enabled: false } })
        const movement = axis === "x" ? { x: 30, y: 8 } : { x: 8, y: 30 }
        const expectedDelta = axis === "x" ? { x: 30, y: 0 } : { x: 0, y: 30 }

        interaction.pointerDown({ id: 1, point: scenario.point })
        interaction.pointerMove({ id: 1, point: { x: scenario.point.x + movement.x, y: scenario.point.y + movement.y }, shiftKey: true })
        callbacks.shift()?.()
        expect(interaction.getSnapshot().previewDelta, `${scenario.id} ${axis} preview`).toEqual(expectedDelta)
        const previewBounds = interaction.getPreviewGeometry(scenario.id)!.bounds
        interaction.pointerUp({ id: 1, point: { x: scenario.point.x + movement.x, y: scenario.point.y + movement.y }, shiftKey: true })
        const committedBounds = engine.getGeometrySnapshot(scenario.id)!.bounds
        expect(committedBounds).toEqual(previewBounds)
        expect(committedBounds).toMatchObject({ x: original.x + expectedDelta.x, y: original.y + expectedDelta.y })
        engine.dispatch({ type: "undo" })
        expect(engine.getGeometrySnapshot(scenario.id)?.bounds).toEqual(original)
        engine.dispatch({ type: "redo" })
        expect(engine.getGeometrySnapshot(scenario.id)?.bounds).toEqual(committedBounds)
      }
    }
  })

  it("updates Shift axis lock while dragging and applies translation snaps only on the locked axis", () => {
    const frames: Array<() => void> = []
    const engine = createDiagramEngine({
      nodes: [
        { id: "moving", kind: "node", x: 0, y: 0, width: 10, height: 10 },
        { id: "fixed", kind: "node", x: 50, y: 0, width: 10, height: 10 },
      ],
      ports: [{ id: "fixed-port", kind: "port", nodeId: "fixed", x: 50, y: 2 }],
    })
    const interaction = createDiagramInteractionController(engine, {
      scheduleFrame: (callback) => frames.push(callback),
      snap: { tolerancePx: 8, snapToPorts: false, snapToAlignment: true, snapToEqualSpacing: false },
    })
    interaction.pointerDown({ id: 1, point: { x: 5, y: 5 } })
    interaction.pointerMove({ id: 1, point: { x: 42, y: 15 }, shiftKey: true })
    frames.shift()?.()
    expect(interaction.getSnapshot().previewDelta).toEqual({ x: 40, y: 0 })
    expect(interaction.getSnapshot().snapGuides.length).toBeGreaterThan(0)
    expect(interaction.getSnapshot().snapGuides.every((guide) => guide.axis === "x")).toBe(true)
    const alignedPreview = interaction.getPreviewGeometry("moving")!.bounds
    interaction.pointerUp({ id: 1, point: { x: 42, y: 15 }, shiftKey: true })
    expect(engine.getGeometrySnapshot("moving")?.bounds).toEqual(alignedPreview)

    const spacingEngine = createDiagramEngine({
      nodes: [
        { id: "before", kind: "node", x: 0, y: 0, width: 10, height: 10 },
        { id: "spacing-moving", kind: "node", x: 31, y: 0, width: 10, height: 10 },
        { id: "after", kind: "node", x: 60, y: 0, width: 10, height: 10 },
      ],
    })
    const spacingInteraction = createDiagramInteractionController(spacingEngine, {
      scheduleFrame: (callback) => frames.push(callback),
      snap: { tolerancePx: 6, snapToPorts: false, snapToAlignment: false, snapToEqualSpacing: true },
    })
    spacingInteraction.pointerDown({ id: 2, point: { x: 36, y: 5 } })
    spacingInteraction.pointerMove({ id: 2, point: { x: 30, y: 10 }, shiftKey: true })
    frames.shift()?.()
    expect(spacingInteraction.getSnapshot().previewDelta).toEqual({ x: -1, y: 0 })
    expect(spacingInteraction.getSnapshot().snapGuides).toHaveLength(2)
    expect(spacingInteraction.getSnapshot().snapGuides.every((guide) => guide.kind === "equal-spacing" && guide.axis === "x")).toBe(true)
    spacingInteraction.pointerUp({ id: 2, point: { x: 30, y: 10 }, shiftKey: true })
    expect(spacingEngine.getGeometrySnapshot("spacing-moving")?.bounds.y).toBe(0)
    expect(spacingEngine.getGeometrySnapshot("spacing-moving")?.bounds.x).toBe(30)

    const portEngine = createDiagramEngine({
      nodes: [
        { id: "port-moving", kind: "node", x: 0, y: 0, width: 10, height: 10 },
        { id: "port-owner", kind: "node", x: 40, y: 0, width: 20, height: 20 },
      ],
      ports: [{ id: "snap-port", kind: "port", nodeId: "port-owner", x: 10, y: 2 }],
    })
    const portInteraction = createDiagramInteractionController(portEngine, {
      scheduleFrame: (callback) => frames.push(callback),
      snap: { tolerancePx: 8, snapToPorts: true, snapToAlignment: false, snapToEqualSpacing: false },
    })
    portInteraction.pointerDown({ id: 3, point: { x: 5, y: 5 } })
    portInteraction.pointerMove({ id: 3, point: { x: 48, y: 8 }, shiftKey: true })
    frames.shift()?.()
    expect(portInteraction.getSnapshot().previewDelta).toEqual({ x: 50, y: 0 })
    portInteraction.pointerUp({ id: 3, point: { x: 48, y: 8 }, shiftKey: true })
    expect(portEngine.getScene().entities.nodesById.get("port-moving")).toMatchObject({ x: 50, y: 0 })
  })

  it("latches the selection axis across direction changes and chooses again after Shift is pressed", () => {
    const frames: Array<() => void> = []
    const engine = createDiagramEngine({ nodes: [{ id: "moving", kind: "node", x: 0, y: 0, width: 20, height: 20 }] })
    const interaction = createDiagramInteractionController(engine, {
      scheduleFrame: (callback) => frames.push(callback),
      snap: { gridSize: 10, snapToPorts: false, snapToAlignment: false, snapToEqualSpacing: false },
    })
    interaction.pointerDown({ id: 1, point: { x: 10, y: 10 } })
    interaction.pointerMove({ id: 1, point: { x: 40, y: 20 }, shiftKey: true })
    frames.shift()?.()
    expect(interaction.getSnapshot().previewDelta).toEqual({ x: 30, y: 0 })

    interaction.pointerMove({ id: 1, point: { x: 40, y: 41 }, shiftKey: true })
    frames.shift()?.()
    expect(interaction.getSnapshot().previewDelta).toEqual({ x: 30, y: 0 })
    const horizontalPreview = interaction.getPreviewGeometry("moving")!.bounds

    interaction.pointerMove({ id: 1, point: { x: 40, y: 41 }, shiftKey: false })
    frames.shift()?.()
    expect(interaction.getSnapshot().previewDelta).toEqual({ x: 30, y: 30 })
    interaction.pointerMove({ id: 1, point: { x: 40, y: 41 }, shiftKey: true })
    frames.shift()?.()
    expect(interaction.getSnapshot().previewDelta).toEqual({ x: 0, y: 30 })
    interaction.pointerMove({ id: 1, point: { x: 40, y: 20 }, shiftKey: true })
    frames.shift()?.()
    expect(interaction.getSnapshot().previewDelta).toEqual({ x: 0, y: 10 })
    const preview = interaction.getPreviewGeometry("moving")!.bounds
    interaction.pointerUp({ id: 1, point: { x: 40, y: 20 }, shiftKey: true })
    expect(engine.getGeometrySnapshot("moving")!.bounds).toEqual(preview)
    expect(preview.y).toBe(10)
    expect(horizontalPreview.x).toBe(30)
  })

  it("keeps Shift-click additive selection and releases the axis lock when Shift is lifted", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine(scene)
    engine.dispatch({ type: "setSelection", selection: { ids: ["n1"], primaryId: "n1" } })
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), snap: { enabled: false } })
    interaction.pointerDown({ id: 1, point: { x: 300, y: 30 }, shiftKey: true })
    expect(engine.getScene().selection.ids).toEqual(["n1", "n2"])
    interaction.pointerUp({ id: 1, point: { x: 300, y: 30 }, shiftKey: true })

    interaction.pointerDown({ id: 2, point: { x: 10, y: 10 } })
    interaction.pointerMove({ id: 2, point: { x: 40, y: 18 }, shiftKey: true })
    callbacks.shift()?.()
    expect(interaction.getSnapshot().previewDelta).toEqual({ x: 30, y: 0 })
    interaction.pointerMove({ id: 2, point: { x: 40, y: 18 }, shiftKey: false })
    callbacks.shift()?.()
    expect(interaction.getSnapshot().previewDelta).toEqual({ x: 30, y: 8 })
    interaction.pointerUp({ id: 2, point: { x: 40, y: 18 }, shiftKey: false })
    expect(engine.getScene().entities.nodesById.get("n1")).toMatchObject({ x: 30, y: 8 })
  })

  it("keeps grid snapping on the active Shift-drag axis", () => {
    const frames: Array<() => void> = []
    const engine = createDiagramEngine({ nodes: [{ id: "grid-moving", kind: "node", x: 3, y: 5, width: 10, height: 10 }] })
    const interaction = createDiagramInteractionController(engine, {
      scheduleFrame: (callback) => frames.push(callback),
      snap: { gridSize: 10, snapToPorts: false, snapToAlignment: false, snapToEqualSpacing: false },
    })
    interaction.pointerDown({ id: 1, point: { x: 8, y: 10 } })
    interaction.pointerMove({ id: 1, point: { x: 21, y: 17 }, shiftKey: true })
    frames.shift()?.()
    expect(interaction.getSnapshot().previewDelta).toEqual({ x: 17, y: 0 })
    interaction.pointerUp({ id: 1, point: { x: 21, y: 17 }, shiftKey: true })
    expect(engine.getScene().entities.nodesById.get("grid-moving")).toMatchObject({ x: 20, y: 5 })
  })

  it("selects and moves a port owner instead of selecting the immovable port", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine(scene)
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), snap: { enabled: false } })
    expect(engine.canMove(["p1"])).toBe(false)
    controller.pointerDown({ id: 1, point: { x: 100, y: 30 } })
    expect(engine.getScene().selection.ids).toEqual(["n1"])
    expect(controller.getSnapshot().tool).toBe("drag-selection")
    controller.pointerMove({ id: 1, point: { x: 115, y: 40 } })
    callbacks[0]!()
    expect(controller.getPreviewGeometry("n1")?.bounds).toMatchObject({ x: 15, y: 10 })
    controller.pointerUp({ id: 1, point: { x: 115, y: 40 } })
    expect(engine.getScene().entities.nodesById.get("n1")).toMatchObject({ x: 15, y: 10 })
    expect(engine.getScene().selection.ids).toEqual(["n1"])
  })

  it("selects a port directly without starting a host drag and supports Shift multi-selection", () => {
    const engine = createDiagramEngine(scene)
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), portSelectionBehavior: "port", snap: { enabled: false } })
    controller.pointerDown({ id: 1, point: { x: 100, y: 30 } })
    expect(engine.getScene().selection).toEqual({ ids: ["p1"], primaryId: "p1" })
    expect(controller.getSnapshot().tool).toBe("select")
    controller.pointerMove({ id: 1, point: { x: 115, y: 40 } })
    controller.pointerUp({ id: 1, point: { x: 115, y: 40 } })
    expect(engine.getScene().entities.nodesById.get("n1")).toMatchObject({ x: 0, y: 0 })

    engine.dispatch({ type: "setSelection", selection: { ids: ["n2"], primaryId: "n2" } })
    controller.pointerDown({ id: 2, point: { x: 100, y: 30 }, shiftKey: true })
    expect(engine.getScene().selection).toEqual({ ids: ["n2", "p1"], primaryId: "p1" })
    expect(controller.getSnapshot().tool).toBe("select")
    controller.pointerUp({ id: 2, point: { x: 100, y: 30 }, shiftKey: true })

    controller.pointerDown({ id: 3, point: { x: 100, y: 30 }, shiftKey: true })
    expect(engine.getScene().selection).toEqual({ ids: ["n2"], primaryId: "n2" })
    expect(controller.getSnapshot().tool).toBe("select")
    controller.pointerUp({ id: 3, point: { x: 100, y: 30 }, shiftKey: true })
    expect(engine.getScene().entities.nodesById.get("n1")).toMatchObject({ x: 0, y: 0 })
  })

  it("does not snap or commit selection clicks or sub-threshold movement", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "n", kind: "node", x: 14, y: 14, width: 20, height: 20, portIds: [] }],
      edges: [], ports: [], texts: [], shapes: [],
      viewport: { x: 0, y: 0, width: 100, height: 100, zoom: 1 },
    })
    const frames: Array<() => void> = []
    const interaction = createDiagramInteractionController(engine, { snap: { gridSize: 10, tolerancePx: 8, snapToPorts: false, snapToAlignment: false, snapToEqualSpacing: false }, scheduleFrame: (callback) => frames.push(callback) })
    const history = engine.getDiagnostics().undoDepth

    interaction.pointerDown({ id: 1, point: { x: 16, y: 16 } })
    interaction.pointerUp({ id: 1, point: { x: 16, y: 16 } })
    expect(engine.getScene().selection.ids).toEqual(["n"])
    expect(engine.getScene().entities.nodesById.get("n")).toMatchObject({ x: 14, y: 14 })
    expect(interaction.getCommitCount()).toBe(0)
    expect(engine.getDiagnostics().undoDepth).toBe(history)

    interaction.pointerDown({ id: 2, point: { x: 16, y: 16 } })
    interaction.pointerMove({ id: 2, point: { x: 18, y: 18 } })
    frames.shift()?.()
    expect(interaction.getSnapshot().previewDelta).toBeNull()
    expect(interaction.getSnapshot().snapResult).toBeNull()
    interaction.pointerUp({ id: 2, point: { x: 18, y: 18 } })
    expect(engine.getScene().entities.nodesById.get("n")).toMatchObject({ x: 14, y: 14 })
    expect(interaction.getCommitCount()).toBe(0)
    expect(engine.getDiagnostics().undoDepth).toBe(history)

    interaction.pointerDown({ id: 3, point: { x: 16, y: 16 }, shiftKey: true })
    interaction.pointerUp({ id: 3, point: { x: 16, y: 16 }, shiftKey: true })
    expect(engine.getScene().selection.ids).toEqual([])
    expect(interaction.getCommitCount()).toBe(0)
    expect(engine.getScene().entities.nodesById.get("n")).toMatchObject({ x: 14, y: 14 })

    interaction.pointerDown({ id: 4, point: { x: 16, y: 16 } })
    interaction.pointerMove({ id: 4, point: { x: 23, y: 16 } })
    frames.shift()?.()
    expect(interaction.getSnapshot().snapResult?.source).toBe("grid")
    const snapped = interaction.getSnapshot().previewDelta!
    interaction.pointerUp({ id: 4, point: { x: 23, y: 16 } })
    expect(engine.getScene().entities.nodesById.get("n")).toMatchObject({ x: 14 + snapped.x, y: 14 + snapped.y })
    expect(interaction.getCommitCount()).toBe(1)
  })

  it("moves free edge endpoints and route points as one undoable drag", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine({
      edges: [{ id: "free", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 0 } }, points: [{ x: 50, y: 20 }] }],
    })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), snap: { enabled: false } })
    controller.pointerDown({ id: 1, point: { x: 50, y: 20 } })
    expect(engine.getScene().selection.ids).toEqual(["free"])
    controller.pointerMove({ id: 1, point: { x: 70, y: 35 } })
    callbacks[0]!()
    expect(controller.getPreviewGeometry("free")?.path).toEqual([{ x: 20, y: 15 }, { x: 70, y: 35 }, { x: 120, y: 15 }])
    controller.pointerUp({ id: 1, point: { x: 70, y: 35 } })
    const moved = engine.getScene().entities.edgesById.get("free")!
    expect(moved).toMatchObject({
      source: { kind: "point", point: { x: 20, y: 15 } },
      target: { kind: "point", point: { x: 120, y: 15 } },
      points: [{ x: 70, y: 35 }],
    })
    expect(controller.getCommitCount()).toBe(1)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.get("free")).toMatchObject({ source: { point: { x: 0, y: 0 } }, target: { point: { x: 100, y: 0 } }, points: [{ x: 50, y: 20 }] })
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.edgesById.get("free")).toEqual(moved)
  })

  it("moves an attached edge route without detaching node or port endpoints", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine({
      nodes: [
        { id: "a", kind: "node", x: 0, y: 0, width: 20, height: 20 },
        { id: "b", kind: "node", x: 200, y: 0, width: 20, height: 20 },
      ],
      ports: [
        { id: "pa", kind: "port", nodeId: "a", x: 20, y: 10 },
        { id: "pb", kind: "port", nodeId: "b", x: 0, y: 10 },
      ],
      edges: [{ id: "attached", kind: "edge", source: { kind: "port", portId: "pa" }, target: { kind: "node", nodeId: "b" }, points: [{ x: 80, y: 40 }, { x: 120, y: 40 }] }],
    })
    const original = engine.getScene().entities.edgesById.get("attached")!
    engine.dispatch({ type: "setSelection", selection: { ids: ["attached"], primaryId: "attached" } })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), snap: { enabled: false } })
    controller.pointerDown({ id: 1, point: { x: 80, y: 40 } })
    controller.pointerMove({ id: 1, point: { x: 95, y: 35 } })
    callbacks[0]!()
    expect(controller.getPreviewGeometry("attached")?.path).toEqual([{ x: 20, y: 10 }, { x: 95, y: 35 }, { x: 135, y: 35 }, { x: 210, y: 10 }])
    controller.pointerUp({ id: 1, point: { x: 95, y: 35 } })
    const moved = engine.getScene().entities.edgesById.get("attached")!
    expect(moved.source).toEqual(original.source)
    expect(moved.target).toEqual(original.target)
    expect(moved.points).toEqual([{ x: 95, y: 35 }, { x: 135, y: 35 }])
    expect(engine.getGeometrySnapshot("attached")?.path?.[0]).toEqual({ x: 20, y: 10 })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.get("attached")).toEqual(original)
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.edgesById.get("attached")).toEqual(moved)
  })

  it("uses identical snapped deltas for preview and commit with zoom-scaled tolerance", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine({
      nodes: [{ id: "moving", kind: "node", x: 3, y: 5, width: 10, height: 10 }],
      viewport: { x: 0, y: 0, width: 500, height: 300, zoom: 2 },
    })
    const controller = createDiagramInteractionController(engine, {
      scheduleFrame: (callback) => callbacks.push(callback),
      snap: { gridSize: 10, snapToPorts: false, snapToAlignment: false, snapToEqualSpacing: false, tolerancePx: 6 },
    })
    controller.pointerDown({ id: 1, point: { x: 8, y: 10 } })
    controller.pointerMove({ id: 1, point: { x: 21, y: 17 } })
    callbacks[0]!()
    const preview = controller.getPreviewGeometry("moving")!.bounds
    expect(preview).toMatchObject({ x: 20, y: 10 })
    controller.pointerUp({ id: 1, point: { x: 21, y: 17 } })
    const committed = engine.getGeometrySnapshot("moving")!.bounds
    expect(committed).toEqual(preview)
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("moving")!.bounds).toMatchObject({ x: 3, y: 5 })
  })

  it("uses strict grid as the deterministic winner over off-grid port snaps during movement", () => {
    const move = (strictGrid: boolean, withPort: boolean) => {
      const engine = createDiagramEngine({
        nodes: [
          { id: "moving", kind: "node", x: 14, y: 14, width: 10, height: 10 },
          ...(withPort ? [{ id: "target", kind: "node" as const, x: 48, y: 18, width: 20, height: 20 }] : []),
        ],
        ports: withPort ? [{ id: "off-grid-port", kind: "port", nodeId: "target", x: 5, y: 5 }] : [],
      })
      const controller = createDiagramInteractionController(engine, {
        scheduleFrame: (callback) => callback(),
        snap: { gridSize: 10, strictGrid, tolerancePx: 8, snapToPorts: withPort, snapToAlignment: false, snapToEqualSpacing: false },
      })
      controller.pointerDown({ id: 1, point: { x: 15, y: 15 } })
      controller.pointerMove({ id: 1, point: { x: 54, y: 24 } })
      const preview = controller.getPreviewGeometry("moving")!.bounds
      controller.pointerUp({ id: 1, point: { x: 54, y: 24 } })
      expect(engine.getGeometrySnapshot("moving")!.bounds).toEqual(preview)
      return preview
    }
    expect(move(true, false)).toMatchObject({ x: 50, y: 20 })
    expect(move(true, true)).toMatchObject({ x: 50, y: 20 })
    expect(move(false, true)).toMatchObject({ x: 53, y: 23 })
  })

  it("snaps new ports to strict-grid host-local positions while preserving exact grid vertices", () => {
    const engine = createDiagramEngine({ shapes: [
      { id: "rect", kind: "shape", shape: "rect", x: 13, y: 17, width: 80, height: 60 },
      { id: "line", kind: "shape", shape: "line", x: 0, y: 40, width: 100, height: 0, points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }] },
    ] })
    const controller = createDiagramInteractionController(engine, { snap: { gridSize: 10, strictGrid: true } })
    const place = (id: string, hostId: string, point: DiagramPoint) => {
      expect(controller.beginPortCreation(id, { id: 1, point }, { hostId })).toBe(true)
      const preview = controller.getSnapshot().portCreationPreview!
      expect(preview.point.x % 10).toBe(0)
      expect(preview.point.y % 10).toBe(0)
      controller.pointerDown({ id: 1, point })
      controller.pointerUp({ id: 1, point })
      expect(engine.getScene().entities.portsById.has(id)).toBe(true)
      expect(engine.getGeometrySnapshot(id)?.point).toEqual(preview.point)
      return preview
    }
    const rectPort = place("rect-port", "rect", { x: 37, y: 43 })
    expect(rectPort.point).toEqual({ x: 40, y: 40 })
    const vertexPort = place("vertex-port", "line", { x: 53, y: 42 })
    expect(vertexPort.anchor).toEqual({ kind: "vertex", index: 1 })
    expect(vertexPort.point).toEqual({ x: 50, y: 40 })
    const segmentPort = place("segment-port", "line", { x: 37, y: 43 })
    expect(segmentPort.anchor).toEqual({ kind: "local", x: 40, y: 0 })
    expect(segmentPort.point).toEqual({ x: 40, y: 40 })
  })

  it("preserves hosted port anchors while strict-grid movement snaps the host", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "host", kind: "node", x: 14, y: 14, width: 30, height: 30 }],
      ports: [{ id: "anchor", kind: "port", hostId: "host", anchor: { kind: "local", x: 15, y: 15 } }],
    })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { gridSize: 10, strictGrid: true } })
    controller.pointerDown({ id: 1, point: { x: 15, y: 15 } })
    controller.pointerMove({ id: 1, point: { x: 54, y: 24 } })
    const previewHost = controller.getPreviewGeometry("host")!.bounds
    const previewPort = controller.getPreviewGeometry("anchor")!.point
    expect(previewHost).toMatchObject({ x: 50, y: 20 })
    controller.pointerUp({ id: 1, point: { x: 54, y: 24 } })
    expect(engine.getGeometrySnapshot("host")!.bounds).toEqual(previewHost)
    expect(engine.getGeometrySnapshot("anchor")!.point).toEqual(previewPort)
    expect(engine.getScene().entities.portsById.get("anchor")?.anchor).toEqual({ kind: "local", x: 15, y: 15 })
    expect(engine.getGeometrySnapshot("anchor")?.point).toEqual({ x: 65, y: 35 })
  })

  it("normalizes each grouped member independently onto the strict grid in preview and commit", () => {
    const engine = createDiagramEngine({ shapes: [
      { id: "first", kind: "shape", shape: "rect", x: 13, y: 17, width: 20, height: 30 },
      { id: "second", kind: "shape", shape: "rect", x: 47, y: 51, width: 30, height: 20 },
    ] })
    engine.dispatch({ type: "groupEntities", id: "group", ids: ["first", "second"] })
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { gridSize: 10, strictGrid: true } })
    interaction.pointerDown({ id: 30, point: { x: 15, y: 20 } })
    interaction.pointerMove({ id: 30, point: { x: 42, y: 48 } })
    const preview = ["first", "second"].map((id) => interaction.getPreviewGeometry(id)!.bounds)
    const previewGroup = interaction.getPreviewGeometry("group")!.bounds
    expect(previewGroup.x % 10).toBe(0)
    expect(previewGroup.y % 10).toBe(0)
    expect(engine.getScene().entities.shapesById.get("first")?.x).toBe(0)
    interaction.pointerUp({ id: 30, point: { x: 42, y: 48 } })
    const committed = ["first", "second"].map((id) => engine.getGeometrySnapshot(id)!.bounds)
    expect(committed).toEqual(preview)
    expect(engine.getGeometrySnapshot("group")?.bounds).toEqual(previewGroup)
    expect(engine.getScene().entities.shapesById.get("first")?.x).toBe(0)
    expect(engine.getDiagnostics().undoDepth).toBe(2)
  })

  it("keeps attached port world coordinates on-grid after strict-grid host resize", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "host", kind: "node", x: 10, y: 10, width: 40, height: 40 }],
      ports: [{ id: "anchor", kind: "port", hostId: "host", anchor: { kind: "local", x: 13, y: 17 } }],
    })
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { gridSize: 10, strictGrid: true } })
    expect(interaction.beginResizeHandle("host", "se", { id: 31, point: { x: 50, y: 50 } })).toBe(true)
    interaction.pointerMove({ id: 31, point: { x: 67, y: 63 } })
    const previewPort = interaction.getPreviewGeometry("anchor")!.point!
    expect([previewPort.x, previewPort.y].every((value) => value % 10 === 0)).toBe(true)
    interaction.pointerUp({ id: 31, point: { x: 67, y: 63 } })
    expect(engine.getGeometrySnapshot("anchor")?.point).toEqual(previewPort)
    expect([engine.getGeometrySnapshot("anchor")!.point!.x, engine.getGeometrySnapshot("anchor")!.point!.y].every((value) => value % 10 === 0)).toBe(true)
  })

  it("snaps every resized line and cubic path vertex in preview and commit", () => {
    const engine = createDiagramEngine({ shapes: [
      { id: "polyline", kind: "shape", shape: "line", x: 10, y: 10, width: 40, height: 30, points: [{ x: 0, y: 0 }, { x: 15, y: 15 }, { x: 40, y: 30 }] },
      { id: "bezier", kind: "shape", shape: "line", x: 10, y: 60, width: 40, height: 30, pathContours: [{ closed: false, segments: [{ kind: "cubic", start: { x: 0, y: 0 }, control1: { x: 13, y: 7 }, control2: { x: 27, y: 23 }, end: { x: 40, y: 30 } }] }] },
    ] })
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { gridSize: 10, strictGrid: true } })
    expect(interaction.beginResizeHandle("polyline", "se", { id: 33, point: { x: 50, y: 40 } })).toBe(true)
    interaction.pointerMove({ id: 33, point: { x: 67, y: 57 } })
    const previewLine = interaction.getPreviewGeometry("polyline")!
    const previewPoints = previewLine.path ?? []
    expect(previewPoints.every((point) => point.x % 10 === 0 && point.y % 10 === 0)).toBe(true)
    interaction.pointerUp({ id: 33, point: { x: 67, y: 57 } })
    const scene = engine.serialize()
    const line = scene.shapes.find((shape) => shape.id === "polyline")!
    const lineWorld = line.points!.map((point) => ({ x: line.x + point.x, y: line.y + point.y }))
    expect(lineWorld.every((point) => point.x % 10 === 0 && point.y % 10 === 0)).toBe(true)
    expect(engine.getGeometrySnapshot("polyline")?.path).toEqual(previewPoints)
    const cubicResize = engine.dispatch({ type: "resizeEntities", entries: [{ id: "bezier", width: 60, height: 50 }], snap: { gridSize: 10, strictGrid: true } })
    expect(cubicResize.changed).toBe(true)
    const cubic = engine.serialize().shapes.find((shape) => shape.id === "bezier")!
    const cubicSegment = cubic.pathContours![0]!.segments[0]!
    const cubicWorld = cubicSegment.kind === "cubic" ? [cubicSegment.start, cubicSegment.control1, cubicSegment.control2, cubicSegment.end].map((point) => ({ x: cubic.x + point.x, y: cubic.y + point.y })) : []
    expect(cubicWorld.every((point) => point.x % 10 === 0 && point.y % 10 === 0)).toBe(true)
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "undo" })
    expect(engine.serialize().shapes.find((shape) => shape.id === "polyline")?.points).toEqual([{ x: 0, y: 0 }, { x: 15, y: 15 }, { x: 40, y: 30 }])
    engine.dispatch({ type: "redo" })
    engine.dispatch({ type: "redo" })
    expect(engine.serialize().shapes.find((shape) => shape.id === "polyline")?.points).toEqual(line.points)
  })

  it("keeps automatic orthogonal route vertices on the strict grid after obstacle changes", () => {
    const engine = createDiagramEngine({ shapes: [{ id: "obstacle", kind: "shape", shape: "rect", x: 48, y: 24, width: 22, height: 26 }] })
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { gridSize: 10, strictGrid: true } })
    expect(interaction.beginEdgeCreation("auto-wire", { id: 32, point: { x: 10, y: 30 } }, { mode: "auto", terminalLead: 12, clearance: 3 })).toBe(true)
    interaction.pointerMove({ id: 32, point: { x: 110, y: 30 } })
    const preview = interaction.getSnapshot().edgeCreationPreview!
    expect(preview.path.every((point) => point.x % 10 === 0 && point.y % 10 === 0)).toBe(true)
    interaction.pointerUp({ id: 32, point: { x: 110, y: 30 } })
    expect(engine.getGeometrySnapshot("auto-wire")?.path).toEqual(preview.path)
    engine.dispatch({ type: "moveEntities", ids: ["obstacle"], delta: { x: 13, y: 17 }, snap: { gridSize: 10, strictGrid: true } })
    const rerouted = engine.getGeometrySnapshot("auto-wire")?.path ?? []
    expect(rerouted.every((point) => point.x % 10 === 0 && point.y % 10 === 0)).toBe(true)
  })

  it("snaps resize bounds from aligned and unaligned geometry on every handle and commits the preview", () => {
    const handles = ["n", "s", "e", "w", "nw", "ne", "sw", "se"] as const
    for (const aligned of [true, false]) for (const handle of handles) {
      const source = aligned ? { x: 10, y: 20, width: 40, height: 30 } : { x: 13, y: 17, width: 43, height: 32 }
      const engine = createDiagramEngine({ shapes: [{ id: "shape", kind: "shape", shape: "rect", ...source }] })
      const start = {
        x: handle.includes("w") ? source.x : handle.includes("e") ? source.x + source.width : source.x + source.width / 2,
        y: handle.includes("n") ? source.y : handle.includes("s") ? source.y + source.height : source.y + source.height / 2,
      }
      const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { gridSize: 10, strictGrid: true } })
      expect(controller.beginResizeHandle("shape", handle, { id: 1, point: start })).toBe(true)
      const point = { x: start.x + (handle.includes("w") ? -7 : handle.includes("e") ? 7 : 0), y: start.y + (handle.includes("n") ? -7 : handle.includes("s") ? 7 : 0) }
      controller.pointerMove({ id: 1, point })
      const entry = controller.getSnapshot().resizePreview!
      expect([entry.x, entry.y, entry.width, entry.height].every((value) => value === undefined || Math.abs(value / 10 - Math.round(value / 10)) < 1e-9)).toBe(true)
      controller.pointerUp({ id: 1, point })
      const bounds = engine.getGeometrySnapshot("shape")!.unrotatedBounds!
      expect({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }).toEqual({ x: entry.x ?? source.x, y: entry.y ?? source.y, width: entry.width, height: entry.height })
    }
  })

  it("snaps line, path and connector endpoints/bends consistently in strict mode", () => {
    const pathEngine = createDiagramEngine()
    const pathController = createDiagramInteractionController(pathEngine, { scheduleFrame: (callback) => callback(), snap: { gridSize: 10, strictGrid: true } })
    expect(pathController.beginPathCreation("path", { id: 1, point: { x: 13, y: 13 } })).toBe(true)
    pathController.pointerMove({ id: 1, point: { x: 37, y: 43 } })
    const pathPreview = pathController.getSnapshot().pathCreationPreview!
    expect(pathPreview).toMatchObject({ vertices: [{ x: 10, y: 10 }], current: { x: 40, y: 40 } })
    pathController.addPathVertex()
    pathController.finishPathCreation()
    expect(pathEngine.getGeometrySnapshot("path")?.path).toEqual([...pathPreview.vertices, pathPreview.current])

    const edgeEngine = createDiagramEngine()
    const edgeController = createDiagramInteractionController(edgeEngine, { scheduleFrame: (callback) => callback(), snap: { gridSize: 10, strictGrid: true } })
    expect(edgeController.beginEdgePathCreation("wire", { id: 2, point: { x: 13, y: 13 } }, { mode: "auto", terminalLead: 10, clearance: 0 })).toBe(true)
    edgeController.pointerMove({ id: 2, point: { x: 87, y: 53 } })
    const edgePreview = edgeController.getSnapshot().edgeCreationPreview!
    expect(edgePreview.source).toEqual({ kind: "point", point: { x: 10, y: 10 } })
    expect(edgePreview.target).toEqual({ kind: "point", point: { x: 90, y: 50 } })
    expect(edgeController.finishEdgePathCreation({ x: 87, y: 53 })).toBe(true)
    const edge = edgeEngine.getScene().entities.edgesById.get("wire")!
    expect(edge.points).toEqual(edgePreview.points)
    expect(edge.points!.every((point) => point.x % 10 === 0 && point.y % 10 === 0)).toBe(true)
    expect(edgeEngine.getGeometrySnapshot("wire")?.path).toEqual(edgePreview.path)
  })

  it("snaps moved free connector endpoints and waypoints, and preserves port bindings", () => {
    const engine = createDiagramEngine({ edges: [{ id: "wire", kind: "edge", source: { kind: "point", point: { x: 10, y: 10 } }, target: { kind: "point", point: { x: 100, y: 100 } }, points: [{ x: 100, y: 10 }] }] })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { gridSize: 10, strictGrid: true } })
    expect(controller.beginEdgeEndpointHandle("wire", "target", { id: 1, point: { x: 100, y: 100 } })).toBe(true)
    controller.pointerMove({ id: 1, point: { x: 107, y: 104 } })
    const previewEndpoint = controller.getSnapshot().edgeEndpointPreview!.point
    expect(previewEndpoint).toEqual({ x: 110, y: 100 })
    controller.pointerUp({ id: 1, point: { x: 107, y: 104 } })
    expect(engine.getGeometrySnapshot("wire")?.path?.at(-1)).toEqual(previewEndpoint)

    const routeEngine = createDiagramEngine({ edges: [{ id: "route", kind: "edge", source: { kind: "point", point: { x: 10, y: 10 } }, target: { kind: "point", point: { x: 100, y: 100 } }, points: [{ x: 100, y: 10 }] }] })
    const routeController = createDiagramInteractionController(routeEngine, { scheduleFrame: (callback) => callback(), snap: { gridSize: 10, strictGrid: true } })
    expect(routeController.beginEdgeWaypointHandle("route", 0, { id: 2, point: { x: 100, y: 10 } })).toBe(true)
    routeController.pointerMove({ id: 2, point: { x: 107, y: 17 } })
    const previewWaypoint = routeController.getSnapshot().pathVertexPreview!.point
    expect(previewWaypoint).toEqual({ x: 110, y: 20 })
    routeController.pointerUp({ id: 2, point: { x: 107, y: 17 } })
    expect(routeEngine.getScene().entities.edgesById.get("route")?.points).toContainEqual(previewWaypoint)

    const boundEngine = createDiagramEngine({ nodes: [{ id: "host", kind: "node", x: 10, y: 10, width: 20, height: 20 }], edges: [{ id: "bound", kind: "edge", source: { kind: "node", nodeId: "host" }, target: { kind: "point", point: { x: 100, y: 10 } } }] })
    const boundController = createDiagramInteractionController(boundEngine, { scheduleFrame: (callback) => callback(), snap: { gridSize: 10, strictGrid: true } })
    expect(boundController.beginEdgeEndpointHandle("bound", "target", { id: 3, point: { x: 100, y: 10 } })).toBe(true)
    boundController.pointerMove({ id: 3, point: { x: 77, y: 47 } })
    boundController.pointerUp({ id: 3, point: { x: 77, y: 47 } })
    expect(boundEngine.getScene().entities.edgesById.get("bound")?.source).toEqual({ kind: "node", nodeId: "host" })
    expect(boundEngine.getScene().entities.edgesById.get("bound")?.target).toEqual({ kind: "point", point: { x: 80, y: 50 } })
  })

  it("grid-aligns rotation centers only when strict grid is requested and keeps ports attached", () => {
    const makeEngine = () => createDiagramEngine({
      nodes: [{ id: "node", kind: "node", x: 13, y: 17, width: 30, height: 20 }],
      ports: [{ id: "port", kind: "port", hostId: "node", anchor: { kind: "local", x: 5, y: 5 } }],
    })
    const strict = makeEngine()
    expect(strict.dispatch({ type: "rotateEntities", entries: [{ id: "node", rotation: 90 }], snap: { gridSize: 10, strictGrid: true } }).changed).toBe(true)
    const bounds = strict.getGeometrySnapshot("node")!.bounds
    expect((bounds.x + bounds.width / 2) % 10).toBe(0)
    expect((bounds.y + bounds.height / 2) % 10).toBe(0)
    expect(strict.getGeometrySnapshot("port")?.point).toEqual(expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }))
    expect(strict.getScene().entities.portsById.has("port")).toBe(true)
    strict.dispatch({ type: "undo" })
    expect(strict.getGeometrySnapshot("node")?.bounds).toMatchObject({ x: 13, y: 17, width: 30, height: 20 })

    const ordinary = makeEngine()
    ordinary.dispatch({ type: "rotateEntities", entries: [{ id: "node", rotation: 90 }] })
    const ordinaryBounds = ordinary.getGeometrySnapshot("node")!.bounds
    expect({ x: ordinaryBounds.x + ordinaryBounds.width / 2, y: ordinaryBounds.y + ordinaryBounds.height / 2 }).toEqual({ x: 28, y: 27 })
  })

  it("lets applications enable or disable port snapping independently", () => {
    const createEngine = () => createDiagramEngine({
      nodes: [
        { id: "moving", kind: "node", x: 0, y: 0, width: 10, height: 10 },
        { id: "target", kind: "node", x: 90, y: 90, width: 20, height: 20 },
      ],
      ports: [{ id: "target-port", kind: "port", nodeId: "target", x: 10, y: 10 }],
    })
    for (const snapToPorts of [true, false]) {
      const callbacks: Array<() => void> = []
      const engine = createEngine()
      const controller = createDiagramInteractionController(engine, {
        scheduleFrame: (callback) => callbacks.push(callback),
        snap: { snapToPorts, snapToAlignment: false, snapToEqualSpacing: false, tolerancePx: 8 },
      })
      controller.pointerDown({ id: 1, point: { x: 5, y: 5 } })
      controller.pointerMove({ id: 1, point: { x: 101, y: 101 } })
      callbacks[0]!()
      expect(controller.getPreviewGeometry("moving")?.bounds.x).toBe(snapToPorts ? 100 : 96)
      controller.cancel()
    }
  })

  it("emits alignment and equal-spacing guides only within tolerance", () => {
    const alignment = createDiagramEngine({
      nodes: [
        { id: "moving", kind: "node", x: 0, y: 0, width: 10, height: 10 },
        { id: "fixed", kind: "node", x: 50, y: 0, width: 10, height: 10 },
      ],
    })
    const aligned = alignment.snapTranslation({ ids: ["moving"], primaryId: "moving" }, { x: 39, y: 0 }, { radius: 2, snapToPorts: false })
    expect(aligned.point).toEqual({ x: 40, y: 0 })
    expect(aligned.guides.some((guide) => guide.kind === "alignment")).toBe(true)
    const outside = alignment.snapTranslation({ ids: ["moving"], primaryId: "moving" }, { x: 20, y: 20 }, { radius: 2, snapToPorts: false })
    expect(outside.guides).toEqual([])

    const spacing = createDiagramEngine({
      nodes: [
        { id: "left", kind: "node", x: 0, y: 0, width: 10, height: 10 },
        { id: "moving", kind: "node", x: 31, y: 0, width: 10, height: 10 },
        { id: "right", kind: "node", x: 60, y: 0, width: 10, height: 10 },
      ],
    })
    const spaced = spacing.snapTranslation({ ids: ["moving"], primaryId: "moving" }, { x: 0, y: 0 }, { radius: 2, snapToPorts: false, snapToEqualSpacing: true })
    expect(spaced.point).toEqual({ x: -1, y: 0 })
    expect(spaced.guides.filter((guide) => guide.kind === "equal-spacing")).toHaveLength(2)
    const outsideSpacing = spacing.snapTranslation({ ids: ["moving"], primaryId: "moving" }, { x: 10, y: 0 }, { radius: 2, snapToPorts: false, snapToEqualSpacing: true })
    expect(outsideSpacing.guides.filter((guide) => guide.kind === "equal-spacing")).toEqual([])

    const runAtZoom = (zoom: number) => {
      const callbacks: Array<() => void> = []
      const engine = createDiagramEngine({
        nodes: [
          { id: "moving", kind: "node", x: 0, y: 0, width: 10, height: 10 },
          { id: "fixed", kind: "node", x: 50, y: 0, width: 10, height: 10 },
        ],
        viewport: { x: 0, y: 0, width: 200, height: 100, zoom },
      })
      const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), snap: { tolerancePx: 6, snapToPorts: false, snapToEqualSpacing: false } })
      controller.pointerDown({ id: 1, point: { x: 5, y: 5 } })
      controller.pointerMove({ id: 1, point: { x: 42, y: 5 } })
      callbacks[0]!()
      return controller.getSnapshot().snapGuides
    }
    expect(runAtZoom(2).some((guide) => guide.kind === "alignment" && guide.start.x === guide.end.x)).toBe(true)
    expect(runAtZoom(4).some((guide) => guide.kind === "alignment" && guide.start.x === guide.end.x)).toBe(false)
  })

  it("snaps a moving object to an aligned guide across a separated horizontal gap", () => {
    const engine = createDiagramEngine({
      viewport: { x: 0, y: 0, width: 900, height: 600, zoom: 1 },
      nodes: [
        { id: "fixed", kind: "node", x: 100, y: 150, width: 110, height: 70 },
        { id: "moving", kind: "node", x: 440, y: 280, width: 110, height: 70 },
      ],
    })
    const result = engine.snapTranslation({ ids: ["moving"], primaryId: "moving" }, { x: 0, y: -129.999992661046 }, { radius: 6, snapToPorts: false, snapToEqualSpacing: false })
    expect(result.source).toBe("alignment")
    expect(result.point).toEqual({ x: 0, y: -130 })
    expect(result.guides).toContainEqual(expect.objectContaining({ kind: "alignment", axis: "y", start: { x: 100, y: 150 }, end: { x: 550, y: 150 } }))
    engine.dispatch({ type: "moveEntities", ids: ["moving"], delta: result.point })
    expect(engine.getScene().entities.nodesById.get("moving")?.y).toBe(150)
  })

  it("keeps nearest equal-spacing guides stable near a farther exact pair across zoom levels", () => {
    for (const zoom of [0.5, 1, 2]) {
      const engine = createDiagramEngine({
        nodes: [
          { id: "near-before", kind: "node", x: -10, y: 0, width: 20, height: 10 },
          { id: "near-after", kind: "node", x: 41, y: 0, width: 10, height: 10 },
          { id: "far-before", kind: "node", x: -100, y: 0, width: 20, height: 10 },
          { id: "far-after", kind: "node", x: 136, y: 0, width: 10, height: 10 },
          { id: "moving", kind: "node", x: 0, y: 0, width: 10, height: 10 },
        ],
        viewport: { x: 0, y: 0, width: 200, height: 100, zoom },
      })
      const frames: Array<() => void> = []
      const interaction = createDiagramInteractionController(engine, {
        scheduleFrame: (callback) => { frames.push(callback) },
        snap: { tolerancePx: 6, snapToPorts: false, snapToAlignment: false, snapToEqualSpacing: true },
      })
      interaction.pointerDown({ id: 1, point: { x: 5, y: 5 } })
      const guideStarts: number[] = []
      for (const x of [28, 28.1, 28.2]) {
        interaction.pointerMove({ id: 1, point: { x, y: 5 } })
        frames.shift()?.()
        const snapshot = interaction.getSnapshot()
        const guide = snapshot.snapGuides.find((entry) => entry.kind === "equal-spacing" && entry.axis === "x")
        expect(guide).toBeDefined()
        guideStarts.push(guide!.start.x)
      }
      expect(guideStarts).toEqual([10, 10, 10])
      const preview = interaction.getSnapshot().previewDelta!
      interaction.pointerUp({ id: 1, point: { x: 28.2, y: 5 } })
      expect(engine.getGeometrySnapshot("moving")?.bounds.x).toBeCloseTo(preview.x)
      expect(engine.hitTest({ x: preview.x + 5, y: 5 })?.id).toBe("moving")
      engine.dispatch({ type: "undo" })
      expect(engine.getScene().entities.nodesById.get("moving")?.x).toBe(0)

      const alignmentEngine = createDiagramEngine({
        nodes: [
          { id: "align-moving", kind: "node", x: 0, y: 0, width: 10, height: 10 },
          { id: "align-fixed", kind: "node", x: 50, y: 0, width: 10, height: 10 },
        ],
        viewport: { x: 0, y: 0, width: 200, height: 100, zoom },
      })
      const alignmentController = createDiagramInteractionController(alignmentEngine, {
        scheduleFrame: (callback) => { frames.push(callback) },
        snap: { tolerancePx: 6, snapToPorts: false, snapToEqualSpacing: false },
      })
      frames.length = 0
      alignmentController.pointerDown({ id: 2, point: { x: 5, y: 5 } })
      alignmentController.pointerMove({ id: 2, point: { x: 42, y: 5 } })
      frames.shift()?.()
      expect(alignmentController.getSnapshot().snapGuides.some((entry) => entry.kind === "alignment")).toBe(true)
    }
  })

  it("keeps viewport and selection outside document revision while undo restores overlap order", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "lower", kind: "node", x: 0, y: 0, width: 30, height: 30 },
        { id: "upper", kind: "node", x: 0, y: 0, width: 30, height: 30 },
      ],
    })
    const initialRevision = engine.getDocumentRevision()
    const initialOrder = engine.getRenderOrder()
    engine.dispatch({ type: "setSelection", selection: { ids: ["upper"], primaryId: "upper" } })
    engine.dispatch({ type: "setViewport", viewport: { x: 20, zoom: 1.25 } })
    expect(engine.getDocumentRevision()).toBe(initialRevision)
    engine.dispatch({ type: "moveNode", id: "upper", delta: { x: 40, y: 0 } })
    const changedRevision = engine.getDocumentRevision()
    engine.dispatch({ type: "setSelection", selection: { ids: ["lower"], primaryId: "lower" } })
    const pan = createDiagramInteractionController(engine)
    pan.setTool("pan")
    pan.pointerDown({ id: 9, point: { x: 0, y: 0 } })
    pan.pointerMove({ id: 9, point: { x: 10, y: 0 } })
    pan.pointerUp({ id: 9, point: { x: 10, y: 0 } })
    engine.dispatch({ type: "setViewport", viewport: { zoom: 0.8 } })
    expect(engine.getDocumentRevision()).toBe(changedRevision)
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("upper")?.x).toBe(0)
    expect(engine.getRenderOrder()).toEqual(initialOrder)
    expect(engine.hitTest({ x: 5, y: 5 })?.id).toBe("upper")
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.nodesById.get("upper")?.x).toBe(40)
  })

  it("cancels a snapped selection drag without changing scene or history", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine({
      nodes: [
        { id: "moving", kind: "node", x: 0, y: 0, width: 10, height: 10 },
        { id: "fixed", kind: "node", x: 50, y: 0, width: 10, height: 10 },
      ],
      selection: { ids: ["moving"], primaryId: "moving" },
    })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback) })
    const before = engine.getScene().entities.nodesById.get("moving")
    const historyDepth = engine.getDiagnostics().undoDepth
    controller.pointerDown({ id: 1, point: { x: 5, y: 5 } })
    controller.pointerMove({ id: 1, point: { x: 42, y: 5 } })
    callbacks[0]!()
    expect(controller.getSnapshot().snapGuides.length).toBeGreaterThan(0)
    controller.cancel()
    expect(engine.getScene().entities.nodesById.get("moving")).toBe(before)
    expect(engine.getDiagnostics().undoDepth).toBe(historyDepth)
    expect(controller.getSnapshot().snapGuides).toEqual([])
  })

  it("previews and commits resize-handle gestures as one history entry", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine(scene)
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback) })

    expect(controller.beginResizeHandle("n1", "se", { id: 1, point: { x: 100, y: 60 } })).toBe(true)
    controller.pointerMove({ id: 1, point: { x: 130, y: 80 } })
    callbacks[0]!()

    expect(controller.getSnapshot().resizePreview).toEqual({ id: "n1", width: 130, height: 80 })
    expect(controller.getPreviewGeometry("n1")?.bounds).toEqual({ x: 0, y: 0, width: 130, height: 80 })
    expect(controller.getPreviewGeometry("p1")?.point).toEqual({ x: 130, y: 40 })
    expect(engine.getScene().entities.nodesById.get("n1")).toMatchObject({ width: 100, height: 60 })

    controller.pointerUp({ id: 1, point: { x: 130, y: 80 } })
    expect(engine.getScene().entities.nodesById.get("n1")).toMatchObject({ width: 130, height: 80 })
    expect(engine.getScene().entities.portsById.get("p1")).toMatchObject({ x: 130, y: 40 })
    expect(controller.getCommitCount()).toBe(1)

    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n1")).toMatchObject({ width: 100, height: 60 })
  })

  it("previews edge endpoint drags by frame and commits one undoable endpoint change", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine({
      edges: [{ id: "edge", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 0 } }, points: [{ x: 40, y: 20 }] }],
    })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback) })
    const original = engine.getScene().entities.edgesById.get("edge")!

    expect(controller.beginEdgeEndpointHandle("edge", "source", { id: 1, point: { x: 0, y: 0 } })).toBe(true)
    controller.pointerMove({ id: 1, point: { x: -10, y: 15 } })
    controller.pointerMove({ id: 1, point: { x: -20, y: 25 } })
    expect(engine.getScene().entities.edgesById.get("edge")).toBe(original)
    expect(callbacks).toHaveLength(1)
    callbacks[0]!()
    expect(controller.getSnapshot().edgeEndpointPreview).toEqual({ id: "edge", endpoint: "source", point: { x: -20, y: 25 } })
    expect(controller.getPreviewGeometry("edge")?.path).toEqual([{ x: -20, y: 25 }, { x: 40, y: 20 }, { x: 100, y: 0 }])
    expect(engine.getScene().entities.edgesById.get("edge")).toBe(original)

    controller.pointerUp({ id: 1, point: { x: -20, y: 25 } })
    expect(engine.getScene().entities.edgesById.get("edge")).toMatchObject({
      source: { kind: "point", point: { x: -20, y: 25 } },
      target: original.target,
      points: original.points,
    })
    expect(controller.getCommitCount()).toBe(1)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.get("edge")).toEqual(original)
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.edgesById.get("edge")?.source).toEqual({ kind: "point", point: { x: -20, y: 25 } })
  })

  it("projects shifted endpoint drags from the stationary endpoint and restores free movement on release", () => {
    const run = (start: DiagramPoint, end: DiagramPoint) => {
      const callbacks: Array<() => void> = []
      const engine = createDiagramEngine({
        edges: [{ id: "edge", kind: "edge", source: { kind: "point", point: { x: 100, y: 0 } }, target: { kind: "point", point: { x: 200, y: 0 } }, points: [{ x: 150, y: 20 }] }],
      })
      const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), snap: { enabled: false } })
      controller.beginEdgeEndpointHandle("edge", "source", { id: 1, point: start })
      controller.pointerMove({ id: 1, point: end, shiftKey: true })
      callbacks.shift()?.()
      return { engine, controller, callbacks }
    }

    const horizontal = run({ x: 100, y: 0 }, { x: 120, y: 15 })
    expect(horizontal.controller.getSnapshot().edgeEndpointPreview?.point.x).toBeCloseTo(200 - Math.hypot(80, 15))
    expect(horizontal.controller.getSnapshot().edgeEndpointPreview?.point.y).toBe(0)
    expect(horizontal.controller.getPreviewGeometry("edge")?.path?.[0]).toEqual(horizontal.controller.getSnapshot().edgeEndpointPreview?.point)
    const horizontalPoint = horizontal.controller.getSnapshot().edgeEndpointPreview!.point
    horizontal.controller.pointerUp({ id: 1, point: { x: 120, y: 15 }, shiftKey: true })
    expect(horizontal.engine.getScene().entities.edgesById.get("edge")?.source).toEqual({ kind: "point", point: horizontalPoint })

    const vertical = run({ x: 100, y: 0 }, { x: 215, y: 40 })
    expect(vertical.controller.getSnapshot().edgeEndpointPreview?.point.x).toBe(200)
    expect(vertical.controller.getSnapshot().edgeEndpointPreview?.point.y).toBeCloseTo(Math.hypot(15, 40))
    const verticalPoint = vertical.controller.getSnapshot().edgeEndpointPreview!.point
    vertical.controller.pointerUp({ id: 1, point: { x: 215, y: 40 }, shiftKey: true })
    expect(vertical.engine.getScene().entities.edgesById.get("edge")?.source).toEqual({ kind: "point", point: verticalPoint })

    const snappedEngine = createDiagramEngine({
      edges: [{ id: "edge", kind: "edge", source: { kind: "point", point: { x: 100, y: 0 } }, target: { kind: "point", point: { x: 200, y: 0 } } }],
    })
    const snappedCallbacks: Array<() => void> = []
    const snapped = createDiagramInteractionController(snappedEngine, { scheduleFrame: (callback) => snappedCallbacks.push(callback), snap: { gridSize: 10 } })
    snapped.beginEdgeEndpointHandle("edge", "source", { id: 1, point: { x: 100, y: 0 } })
    snapped.pointerMove({ id: 1, point: { x: 127, y: 20 }, shiftKey: true })
    snappedCallbacks[0]?.()
    expect(snapped.getSnapshot().edgeEndpointPreview?.point).toEqual({ x: 120, y: 0 })
    snapped.pointerUp({ id: 1, point: { x: 127, y: 20 }, shiftKey: true })
    expect(snappedEngine.getScene().entities.edgesById.get("edge")?.source).toEqual({ kind: "point", point: { x: 120, y: 0 } })

    const toggled = run({ x: 100, y: 0 }, { x: 120, y: 15 })
    toggled.controller.pointerMove({ id: 1, point: { x: 120, y: 15 }, shiftKey: false })
    toggled.callbacks[0]?.()
    expect(toggled.controller.getSnapshot().edgeEndpointPreview?.point).toEqual({ x: 120, y: 15 })
    toggled.controller.pointerUp({ id: 1, point: { x: 120, y: 15 }, shiftKey: false })
    expect(toggled.engine.getScene().entities.edgesById.get("edge")?.source).toEqual({ kind: "point", point: { x: 120, y: 15 } })
  })

  it("keeps the edge endpoint cardinal angle latched across 45 degrees and matches the committed route", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine({
      edges: [{ id: "edge", kind: "edge", source: { kind: "point", point: { x: 100, y: 0 } }, target: { kind: "point", point: { x: 200, y: 0 } }, points: [{ x: 150, y: 20 }] }],
    })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), snap: { gridSize: 10 } })
    controller.beginEdgeEndpointHandle("edge", "source", { id: 1, point: { x: 100, y: 0 } })
    controller.pointerMove({ id: 1, point: { x: 130, y: 10 }, shiftKey: true })
    callbacks.shift()?.()
    expect(controller.getSnapshot().edgeEndpointPreview?.point).toEqual({ x: 130, y: 0 })

    controller.pointerMove({ id: 1, point: { x: 130, y: 31 }, shiftKey: true })
    callbacks.shift()?.()
    expect(controller.getSnapshot().edgeEndpointPreview?.point).toEqual({ x: 120, y: 0 })
    const previewPath = controller.getPreviewGeometry("edge")?.path
    controller.pointerUp({ id: 1, point: { x: 130, y: 31 }, shiftKey: true })
    expect(engine.getGeometrySnapshot("edge")?.path).toEqual(previewPath)
    expect(engine.getScene().entities.edgesById.get("edge")?.source).toEqual({ kind: "point", point: { x: 120, y: 0 } })

    const toggleCallbacks: Array<() => void> = []
    const toggleEngine = createDiagramEngine({ edges: [{ id: "edge", kind: "edge", source: { kind: "point", point: { x: 100, y: 0 } }, target: { kind: "point", point: { x: 200, y: 0 } } }] })
    const toggle = createDiagramInteractionController(toggleEngine, { scheduleFrame: (callback) => toggleCallbacks.push(callback), snap: { enabled: false } })
    toggle.beginEdgeEndpointHandle("edge", "source", { id: 2, point: { x: 100, y: 0 } })
    toggle.pointerMove({ id: 2, point: { x: 130, y: 10 }, shiftKey: true })
    toggleCallbacks.shift()?.()
    toggle.pointerMove({ id: 2, point: { x: 220, y: 100 }, shiftKey: false })
    toggleCallbacks.shift()?.()
    expect(toggle.getSnapshot().edgeEndpointPreview?.point).toEqual({ x: 220, y: 100 })
    toggle.pointerMove({ id: 2, point: { x: 220, y: 100 }, shiftKey: true })
    toggleCallbacks.shift()?.()
    expect(toggle.getSnapshot().edgeEndpointPreview?.point.x).toBe(200)
    expect(toggle.getSnapshot().edgeEndpointPreview?.point.y).toBeCloseTo(Math.hypot(20, 100))
    const relockedPoint = toggle.getSnapshot().edgeEndpointPreview!.point
    toggle.pointerUp({ id: 2, point: { x: 220, y: 100 }, shiftKey: true })
    expect(toggleEngine.getScene().entities.edgesById.get("edge")?.source).toEqual({ kind: "point", point: relockedPoint })
  })

  it("snaps shifted endpoint vectors to all four cardinal angles from either endpoint", () => {
    const cases = [
      { endpoint: "target", point: { x: 110, y: 20 }, expected: { x: Math.hypot(110, 20), y: 0 } },
      { endpoint: "target", point: { x: 20, y: 100 }, expected: { x: 0, y: Math.hypot(20, 100) } },
      { endpoint: "target", point: { x: -100, y: 20 }, expected: { x: -Math.hypot(100, 20), y: 0 } },
      { endpoint: "target", point: { x: 20, y: -100 }, expected: { x: 0, y: -Math.hypot(20, 100) } },
      { endpoint: "source", point: { x: 200, y: 40 }, expected: { x: 100 + Math.hypot(100, 20), y: 20 } },
      { endpoint: "source", point: { x: 120, y: 120 }, expected: { x: 100, y: 20 + Math.hypot(20, 100) } },
      { endpoint: "source", point: { x: 0, y: 40 }, expected: { x: 100 - Math.hypot(100, 20), y: 20 } },
      { endpoint: "source", point: { x: 120, y: -80 }, expected: { x: 100, y: 20 - Math.hypot(20, 100) } },
    ] as const

    for (const [index, scenario] of cases.entries()) {
      const frames: Array<() => void> = []
      const engine = createDiagramEngine({ edges: [{ id: "edge", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 20 } } }] })
      const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => frames.push(callback), snap: { enabled: false } })
      const start = scenario.endpoint === "target" ? { x: 100, y: 20 } : { x: 0, y: 0 }
      controller.beginEdgeEndpointHandle("edge", scenario.endpoint, { id: index, point: start, shiftKey: true })
      controller.pointerMove({ id: index, point: scenario.point, shiftKey: true })
      frames[0]?.()
      const preview = controller.getSnapshot().edgeEndpointPreview!.point
      expect(preview.x).toBeCloseTo(scenario.expected.x)
      expect(preview.y).toBeCloseTo(scenario.expected.y)
      controller.pointerUp({ id: index, point: scenario.point, shiftKey: true })
      const committed = engine.getScene().entities.edgesById.get("edge")![scenario.endpoint]
      expect(committed).toEqual({ kind: "point", point: preview })
      const path = engine.getGeometrySnapshot("edge")?.path
      expect(path?.[scenario.endpoint === "source" ? 0 : path.length - 1]).toEqual(preview)
    }
  })

  it("latches endpoint cardinal direction through 45 degrees and relatches after Shift is pressed", () => {
    const frames: Array<() => void> = []
    const engine = createDiagramEngine({ edges: [{ id: "edge", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 20 } } }] })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => frames.push(callback), snap: { enabled: false } })
    controller.beginEdgeEndpointHandle("edge", "target", { id: 1, point: { x: 100, y: 20 } })
    controller.pointerMove({ id: 1, point: { x: 130, y: 30 }, shiftKey: true })
    frames.shift()?.()
    const firstRadius = Math.hypot(130, 30)
    expect(controller.getSnapshot().edgeEndpointPreview?.point.x).toBeCloseTo(firstRadius)
    expect(controller.getSnapshot().edgeEndpointPreview?.point.y).toBe(0)

    controller.pointerMove({ id: 1, point: { x: 90, y: 100 }, shiftKey: true })
    frames.shift()?.()
    expect(controller.getSnapshot().edgeEndpointPreview?.point.x).toBeCloseTo(Math.hypot(90, 100))
    expect(controller.getSnapshot().edgeEndpointPreview?.point.y).toBe(0)

    controller.pointerMove({ id: 1, point: { x: 90, y: 100 }, shiftKey: false })
    frames.shift()?.()
    expect(controller.getSnapshot().edgeEndpointPreview?.point).toEqual({ x: 90, y: 100 })
    controller.pointerMove({ id: 1, point: { x: 90, y: 100 }, shiftKey: true })
    frames.shift()?.()
    expect(controller.getSnapshot().edgeEndpointPreview?.point.x).toBe(0)
    expect(controller.getSnapshot().edgeEndpointPreview?.point.y).toBeCloseTo(Math.hypot(90, 100))
    const preview = controller.getPreviewGeometry("edge")?.path
    controller.pointerUp({ id: 1, point: { x: 90, y: 100 }, shiftKey: true })
    expect(engine.getGeometrySnapshot("edge")?.path).toEqual(preview)
    expect(engine.getScene().entities.edgesById.get("edge")?.target).toEqual({ kind: "point", point: preview?.[preview.length - 1] })
  })

  it("keeps cardinal snapping and orthogonal connector routes in preview and committed geometry", () => {
    const frames: Array<() => void> = []
    const engine = createDiagramEngine({
      nodes: [{ id: "port-owner", kind: "node", x: 132, y: 3, width: 10, height: 10 }],
      ports: [{ id: "snap-port", kind: "port", nodeId: "port-owner", x: 0, y: 0 }],
      edges: [{ id: "edge", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 20 } }, points: [{ x: 0, y: 20 }, { x: 80, y: 20 }] }],
    })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => frames.push(callback), snap: { tolerancePx: 8, snapToPorts: true, snapToAlignment: false, snapToEqualSpacing: false } })
    controller.beginEdgeEndpointHandle("edge", "target", { id: 1, point: { x: 100, y: 20 } })
    controller.pointerMove({ id: 1, point: { x: 130, y: 30 }, shiftKey: true })
    frames.shift()?.()
    const preview = controller.getPreviewGeometry("edge")?.path
    expect(preview?.[preview.length - 1]).toEqual({ x: 132, y: 0 })
    expect(preview?.[2]).toEqual({ x: 132, y: 20 })
    for (let index = 1; index < (preview?.length ?? 0); index += 1) {
      expect(Math.abs(preview![index - 1]!.x - preview![index]!.x) < 1e-6 || Math.abs(preview![index - 1]!.y - preview![index]!.y) < 1e-6).toBe(true)
    }
    controller.pointerUp({ id: 1, point: { x: 130, y: 30 }, shiftKey: true })
    expect(engine.getGeometrySnapshot("edge")?.path).toEqual(preview)
    expect(engine.getScene().entities.edgesById.get("edge")?.points).toEqual([{ x: 0, y: 20 }, { x: 132, y: 20 }])
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.get("edge")?.points).toEqual([{ x: 0, y: 20 }, { x: 80, y: 20 }])

    const alignmentFrames: Array<() => void> = []
    const alignmentEngine = createDiagramEngine({
      nodes: [{ id: "alignment-node", kind: "node", x: 131, y: -5, width: 10, height: 10 }],
      edges: [{ id: "edge", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 20 } } }],
    })
    const alignment = createDiagramInteractionController(alignmentEngine, {
      scheduleFrame: (callback) => alignmentFrames.push(callback),
      snap: { tolerancePx: 8, snapToPorts: false, snapToAlignment: true, snapToEqualSpacing: false },
    })
    alignment.beginEdgeEndpointHandle("edge", "target", { id: 2, point: { x: 100, y: 20 } })
    alignment.pointerMove({ id: 2, point: { x: 130, y: 30 }, shiftKey: true })
    alignmentFrames[0]?.()
    expect(alignment.getSnapshot().edgeEndpointPreview?.point).toEqual({ x: 136, y: 0 })
    alignment.pointerUp({ id: 2, point: { x: 130, y: 30 }, shiftKey: true })
    expect(alignmentEngine.getGeometrySnapshot("edge")?.path?.[1]).toEqual({ x: 136, y: 0 })
  })

  it("keeps selection movement diagonal with ortho enabled while preserving grid and Shift snapping", () => {
    const engine = createDiagramEngine({ shapes: [{ id: "rect", kind: "shape", shape: "rect", x: 0, y: 0, width: 20, height: 10 }] })
    engine.dispatch({ type: "setSelection", selection: { ids: ["rect"], primaryId: "rect" } })
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { ortho: true, snapToAlignment: false, snapToEqualSpacing: false } })
    interaction.pointerDown({ id: 20, point: { x: 10, y: 5 } })
    interaction.pointerMove({ id: 20, point: { x: 31, y: 22 } })
    expect(interaction.getSnapshot().previewDelta).toEqual({ x: 21, y: 17 })
    interaction.pointerUp({ id: 20, point: { x: 31, y: 22 } })
    expect(engine.getScene().entities.shapesById.get("rect")).toMatchObject({ x: 21, y: 17 })

    const gridEngine = createDiagramEngine({ shapes: [{ id: "grid-rect", kind: "shape", shape: "rect", x: 0, y: 0, width: 20, height: 10 }] })
    gridEngine.dispatch({ type: "setSelection", selection: { ids: ["grid-rect"], primaryId: "grid-rect" } })
    const gridInteraction = createDiagramInteractionController(gridEngine, { scheduleFrame: (callback) => callback(), snap: { ortho: true, gridSize: 10, snapToAlignment: false, snapToEqualSpacing: false } })
    gridInteraction.pointerDown({ id: 21, point: { x: 10, y: 5 } })
    gridInteraction.pointerMove({ id: 21, point: { x: 27, y: 23 } })
    expect(gridInteraction.getSnapshot().previewDelta).toEqual({ x: 20, y: 20 })
    gridInteraction.pointerUp({ id: 21, point: { x: 27, y: 23 } })
    expect(gridEngine.getScene().entities.shapesById.get("grid-rect")).toMatchObject({ x: 20, y: 20 })

    const edgeEngine = createDiagramEngine({ edges: [{ id: "edge", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 0 } } }] })
    const edgeInteraction = createDiagramInteractionController(edgeEngine, { scheduleFrame: (callback) => callback(), snap: { ortho: true, enabled: false } })
    edgeInteraction.beginEdgeEndpointHandle("edge", "target", { id: 22, point: { x: 100, y: 0 } })
    edgeInteraction.pointerMove({ id: 22, point: { x: 130, y: 25 } })
    const editedEndpoint = edgeInteraction.getSnapshot().edgeEndpointPreview?.point!
    expect(editedEndpoint.x === 0 || editedEndpoint.y === 0).toBe(true)
  })

  it("applies ortho to line, path, and connector creation with preview matching commit", () => {
    const lineEngine = createDiagramEngine()
    const line = createDiagramInteractionController(lineEngine, { scheduleFrame: (callback) => callback(), snap: { ortho: true, enabled: false } })
    line.beginLineCreation("line", { id: 22, point: { x: 0, y: 0 } })
    line.pointerMove({ id: 22, point: { x: 30, y: 10 } })
    const linePreview = line.getSnapshot().shapeCreationPreview!
    expect(linePreview.height).toBe(0)
    line.pointerUp({ id: 22, point: { x: 30, y: 10 } })
    expect(lineEngine.getScene().entities.shapesById.get("line")).toEqual(linePreview)

    const pathEngine = createDiagramEngine()
    const path = createDiagramInteractionController(pathEngine, { scheduleFrame: (callback) => callback(), snap: { ortho: true, enabled: false } })
    path.beginPathCreation("path", { id: 23, point: { x: 0, y: 0 } })
    path.pointerMove({ id: 23, point: { x: 30, y: 10 } })
    expect(path.getSnapshot().pathCreationPreview?.current.y).toBe(0)
    expect(path.addPathVertex({ x: 30, y: 10 }, true)).toBe(true)
    expect(pathEngine.getGeometrySnapshot("path")?.path?.[1]?.y).toBe(0)

    const edgeEngine = createDiagramEngine()
    const edge = createDiagramInteractionController(edgeEngine, { scheduleFrame: (callback) => callback(), snap: { ortho: true, enabled: false } })
    edge.beginEdgeCreation("edge", { id: 24, point: { x: 0, y: 0 } })
    edge.pointerMove({ id: 24, point: { x: 30, y: 10 } })
    const edgePreview = edge.getSnapshot().edgeCreationPreview!
    expect(edgePreview.target).toMatchObject({ kind: "point", point: { y: 0 } })
    edge.pointerUp({ id: 24, point: { x: 30, y: 10 } })
    expect(edgeEngine.getGeometrySnapshot("edge")?.path).toEqual(edgePreview.path)
  })

  it("keeps every click-to-place path segment orthogonal after object and strict-grid snapping", () => {
    const engine = createDiagramEngine({ edges: [{ id: "snap-target", kind: "edge", source: { kind: "point", point: { x: 100, y: 40 } }, target: { kind: "point", point: { x: 160, y: 40 } } }] })
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { ortho: true, gridSize: 10, strictGrid: true, tolerancePx: 20 } })
    interaction.beginPathCreation("ortho-path", { id: 1, point: { x: 0, y: 0 } })
    interaction.pointerMove({ id: 1, point: { x: 101, y: 42 } })
    const firstPreview = interaction.getSnapshot().pathCreationPreview!
    expect(firstPreview.vertices[0]!.y).toBe(firstPreview.current.y)
    interaction.pointerDown({ id: 1, point: { x: 101, y: 42 } })
    interaction.pointerUp({ id: 1, point: { x: 101, y: 42 } })
    interaction.pointerMove({ id: 1, point: { x: 145, y: 75 } })
    const secondPreview = interaction.getSnapshot().pathCreationPreview!
    interaction.pointerDown({ id: 1, point: { x: 145, y: 75 } })
    interaction.pointerUp({ id: 1, point: { x: 145, y: 75 }, clickCount: 2 })
    const committed = engine.getGeometrySnapshot("ortho-path")!.path!
    for (const [index, point] of committed.slice(1).entries()) {
      const previous = committed[index]!
      expect(point.x === previous.x || point.y === previous.y).toBe(true)
    }
    expect(committed).toEqual(engine.getGeometrySnapshot("ortho-path")!.path)
    expect(secondPreview.vertices.every((point, index) => index === 0 || point.x === secondPreview.vertices[index - 1]!.x || point.y === secondPreview.vertices[index - 1]!.y)).toBe(true)
  })

  it("keeps ortho endpoint drags axis-aligned while free endpoint drags remain free", () => {
    const engine = createDiagramEngine({ shapes: [{ id: "shape-line", kind: "shape", shape: "line", x: 0, y: 100, width: 100, height: 0, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }], edges: [
      { id: "orthogonal-edit", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 0 } } },
      { id: "free-edit", kind: "edge", source: { kind: "point", point: { x: 0, y: 100 } }, target: { kind: "point", point: { x: 100, y: 100 } } },
    ] })
    const ortho = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { ortho: true, enabled: false } })
    ortho.beginEdgeEndpointHandle("orthogonal-edit", "target", { id: 2, point: { x: 100, y: 0 } })
    ortho.pointerMove({ id: 2, point: { x: 40, y: 40 } })
    expect(ortho.getSnapshot().edgeEndpointPreview!.point.x === 0 || ortho.getSnapshot().edgeEndpointPreview!.point.y === 0).toBe(true)
    const preview = ortho.getSnapshot().edgeEndpointPreview!.point
    ortho.pointerUp({ id: 2, point: { x: 40, y: 40 } })
    expect(engine.getGeometrySnapshot("orthogonal-edit")!.path![1]).toEqual(preview)
    ortho.beginPathVertexHandle("shape-line", 1, { id: 5, point: { x: 100, y: 100 } })
    ortho.pointerMove({ id: 5, point: { x: 40, y: 140 } })
    const pathVertex = ortho.getSnapshot().pathVertexPreview!.point
    expect(pathVertex.x === 0 || pathVertex.y === 100).toBe(true)
    ortho.pointerUp({ id: 5, point: { x: 40, y: 140 } })
    expect(engine.getGeometrySnapshot("shape-line")!.path![1]).toEqual(pathVertex)
    const free = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { ortho: false, enabled: false } })
    free.beginEdgeEndpointHandle("free-edit", "target", { id: 3, point: { x: 100, y: 100 } })
    free.pointerMove({ id: 3, point: { x: 40, y: 140 } })
    expect(free.getSnapshot().edgeEndpointPreview?.point).toEqual({ x: 40, y: 140 })
  })

  it("rejects aggregate route bend limits that explicit waypoint turns exceed", () => {
    const route = routeOrthogonalConnector({ x: 0, y: 0 }, { x: 100, y: 0 }, { terminalLead: 0, waypoints: [{ x: 50, y: 50 }], maxRouteBends: 1 })
    expect(route).toMatchObject({ points: [], diagnostics: [expect.objectContaining({ code: "bend-limit" })] })
    expect(routeOrthogonalConnector({ x: 0, y: 0 }, { x: 100, y: 0 }, { terminalLead: 0, waypoints: [{ x: 50, y: 50 }], maxRouteBends: 3 }).diagnostics).toEqual([])
    const engine = createDiagramEngine()
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { enabled: false } })
    interaction.beginEdgeCreation("limited", { id: 54, point: { x: 0, y: 0 } }, { mode: "auto", terminalLead: 0, waypoints: [{ x: 50, y: 50 }], maxRouteBends: 1 })
    interaction.pointerMove({ id: 54, point: { x: 100, y: 0 } })
    expect(interaction.getSnapshot().edgeCreationPreview?.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ code: "bend-limit" })]))
    interaction.pointerUp({ id: 54, point: { x: 100, y: 0 } })
    expect(engine.getScene().entities.edgesById.has("limited")).toBe(false)
    expect(engine.getDiagnostics().undoDepth).toBe(0)
  })

  it("preserves resize aspect ratio under Shift and grid snapping in preview and commit", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine({ nodes: [{ id: "shape", kind: "node", x: 0, y: 0, width: 100, height: 50 }] })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), snap: { gridSize: 10 } })
    expect(controller.beginResizeHandle("shape", "se", { id: 1, point: { x: 100, y: 50 }, shiftKey: true })).toBe(true)
    controller.pointerMove({ id: 1, point: { x: 127, y: 73 }, shiftKey: true })
    callbacks[0]?.()
    expect(controller.getSnapshot().resizePreview).toEqual({ id: "shape", width: 150, height: 75 })
    controller.pointerUp({ id: 1, point: { x: 127, y: 73 }, shiftKey: true })
    expect(engine.getScene().entities.nodesById.get("shape")).toMatchObject({ width: 150, height: 75 })
    expect(engine.getScene().entities.nodesById.get("shape")!.width / engine.getScene().entities.nodesById.get("shape")!.height).toBe(2)

    const toggleCallbacks: Array<() => void> = []
    const toggleEngine = createDiagramEngine({ nodes: [{ id: "shape", kind: "node", x: 0, y: 0, width: 100, height: 50 }] })
    const toggle = createDiagramInteractionController(toggleEngine, { scheduleFrame: (callback) => toggleCallbacks.push(callback) })
    toggle.beginResizeHandle("shape", "se", { id: 1, point: { x: 100, y: 50 } })
    toggle.pointerMove({ id: 1, point: { x: 130, y: 70 }, shiftKey: true })
    toggleCallbacks[0]?.()
    expect(toggle.getSnapshot().resizePreview?.width).toBe(140)
    expect(toggle.getSnapshot().resizePreview?.height).toBe(70)
    toggle.pointerMove({ id: 1, point: { x: 130, y: 70 }, shiftKey: false })
    toggleCallbacks[1]?.()
    expect(toggle.getSnapshot().resizePreview?.width).toBe(130)
    expect(toggle.getSnapshot().resizePreview?.height).toBe(70)
    toggle.pointerUp({ id: 1, point: { x: 130, y: 70 }, shiftKey: false })
    expect(toggleEngine.getScene().entities.nodesById.get("shape")).toMatchObject({ width: 130, height: 70 })
  })

  it("resizes side handles on one axis, anchors the opposite side, and supports undo and redo", () => {
    const cases = [
      { handle: "n", point: { x: 50, y: -10 }, expected: { x: 0, y: -10, width: 100, height: 50 }, anchor: { x: 50, y: 40 } },
      { handle: "e", point: { x: 110, y: 20 }, expected: { x: 0, y: 0, width: 110, height: 40 }, anchor: { x: 0, y: 20 } },
      { handle: "s", point: { x: 50, y: 50 }, expected: { x: 0, y: 0, width: 100, height: 50 }, anchor: { x: 50, y: 0 } },
      { handle: "w", point: { x: -10, y: 20 }, expected: { x: -10, y: 0, width: 110, height: 40 }, anchor: { x: 100, y: 20 } },
    ] as const

    for (const [index, scenario] of cases.entries()) {
      const callbacks: Array<() => void> = []
      const engine = createDiagramEngine({ nodes: [{ id: "shape", kind: "node", x: 0, y: 0, width: 100, height: 40 }] })
      const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), snap: { enabled: false } })
      const starts = { n: { x: 50, y: 0 }, e: { x: 100, y: 20 }, s: { x: 50, y: 40 }, w: { x: 0, y: 20 } } as const
      expect(controller.beginResizeHandle("shape", scenario.handle, { id: index + 1, point: starts[scenario.handle], shiftKey: true })).toBe(true)
      controller.pointerMove({ id: index + 1, point: scenario.point, shiftKey: true })
      callbacks[0]?.()
      const preview = controller.getSnapshot().resizePreview!
      const previewBounds = { x: preview.x ?? 0, y: preview.y ?? 0, width: preview.width!, height: preview.height! }
      expect({ id: preview.id, ...previewBounds }).toEqual({ id: "shape", ...scenario.expected })
      const oppositeAfter = scenario.handle === "n" || scenario.handle === "s"
        ? { x: previewBounds.x + previewBounds.width / 2, y: scenario.handle === "n" ? previewBounds.y + previewBounds.height : previewBounds.y }
        : { x: scenario.handle === "e" ? previewBounds.x : previewBounds.x + previewBounds.width, y: previewBounds.y + previewBounds.height / 2 }
      expect(oppositeAfter).toEqual(scenario.anchor)
      controller.pointerUp({ id: index + 1, point: scenario.point, shiftKey: true })
      expect(engine.getScene().entities.nodesById.get("shape")).toMatchObject(scenario.expected)
      expect(engine.getDiagnostics().undoDepth).toBe(1)
      engine.dispatch({ type: "undo" })
      expect(engine.getScene().entities.nodesById.get("shape")).toMatchObject({ x: 0, y: 0, width: 100, height: 40 })
      engine.dispatch({ type: "redo" })
      expect(engine.getScene().entities.nodesById.get("shape")).toMatchObject(scenario.expected)
    }
  })

  it("resizes around the original center with Alt and preserves Shift aspect ratio", () => {
    const engine = createDiagramEngine({ nodes: [{ id: "shape", kind: "node", x: 0, y: 0, width: 100, height: 50 }] })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { enabled: false } })
    controller.beginResizeHandle("shape", "se", { id: 1, point: { x: 100, y: 50 } })
    controller.pointerMove({ id: 1, point: { x: 130, y: 80 }, altKey: true })
    const freePreview = controller.getSnapshot().resizePreview!
    expect(freePreview).toMatchObject({ x: -15, y: -15, width: 130, height: 80 })
    expect(freePreview.x! + freePreview.width! / 2).toBe(50)
    expect(freePreview.y! + freePreview.height! / 2).toBe(25)
    controller.pointerUp({ id: 1, point: { x: 130, y: 80 }, altKey: true })
    expect(engine.getScene().entities.nodesById.get("shape")).toMatchObject(freePreview)
    expect(engine.getDiagnostics().undoDepth).toBe(1)

    engine.dispatch({ type: "undo" })
    controller.beginResizeHandle("shape", "se", { id: 2, point: { x: 100, y: 50 }, altKey: true })
    controller.pointerMove({ id: 2, point: { x: 130, y: 80 }, shiftKey: true, altKey: true })
    const proportional = controller.getSnapshot().resizePreview!
    expect(proportional.width! / proportional.height!).toBe(2)
    expect(proportional.x! + proportional.width! / 2).toBe(50)
    expect(proportional.y! + proportional.height! / 2).toBe(25)
    controller.pointerMove({ id: 2, point: { x: 130, y: 80 }, altKey: false })
    const toggled = controller.getSnapshot().resizePreview!
    expect(toggled).toMatchObject({ width: 130, height: 80 })
    controller.pointerUp({ id: 2, point: { x: 130, y: 80 }, altKey: false })
    expect(engine.getScene().entities.nodesById.get("shape")).toMatchObject(toggled)

    controller.beginResizeHandle("shape", "e", { id: 3, point: { x: 130, y: 40 }, altKey: true })
    controller.pointerMove({ id: 3, point: { x: 150, y: 40 }, altKey: true })
    expect(controller.getSnapshot().resizePreview).toMatchObject({ x: -10, width: 150, height: 80 })
    controller.cancel()

    const strictEngine = createDiagramEngine({ nodes: [{ id: "strict", kind: "node", x: 0, y: 0, width: 100, height: 50 }] })
    const strict = createDiagramInteractionController(strictEngine, { scheduleFrame: (callback) => callback(), snap: { gridSize: 10, strictGrid: true } })
    strict.beginResizeHandle("strict", "se", { id: 4, point: { x: 100, y: 50 }, altKey: true })
    strict.pointerMove({ id: 4, point: { x: 130, y: 80 }, altKey: true })
    const strictPreview = strict.getSnapshot().resizePreview!
    expect(strictPreview).toMatchObject({ x: -15, y: -15, width: 130, height: 80 })
    strict.pointerUp({ id: 4, point: { x: 130, y: 80 }, altKey: true })
    expect(strictEngine.getScene().entities.nodesById.get("strict")).toMatchObject(strictPreview)

    const pathEngine = createDiagramEngine({ shapes: [{
      id: "curve", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 50,
      pathContours: [{ closed: true, segments: [
        { kind: "cubic", start: { x: 0, y: 0 }, control1: { x: 30, y: 0 }, control2: { x: 70, y: 0 }, end: { x: 100, y: 0 } },
        { kind: "line", start: { x: 100, y: 0 }, end: { x: 100, y: 50 } },
        { kind: "line", start: { x: 100, y: 50 }, end: { x: 0, y: 50 } },
        { kind: "line", start: { x: 0, y: 50 }, end: { x: 0, y: 0 } },
      ] }],
    }] })
    const path = createDiagramInteractionController(pathEngine, { scheduleFrame: (callback) => callback(), snap: { enabled: false } })
    path.beginResizeHandle("curve", "se", { id: 5, point: { x: 100, y: 50 } })
    path.pointerMove({ id: 5, point: { x: 120, y: 70 }, altKey: true })
    const pathPreview = path.getPreviewGeometry("curve")!
    expect(pathPreview.bounds).toMatchObject({ x: -10, y: -10, width: 120, height: 70 })
    path.pointerUp({ id: 5, point: { x: 120, y: 70 }, altKey: true })
    expect(pathEngine.getGeometrySnapshot("curve")?.pathContours).toEqual(pathPreview.pathContours)
  })

  it("resizes side handles along rotated local axes and cancels without committing", () => {
    for (const rotation of [90, 31]) {
      const callbacks: Array<() => void> = []
      const engine = createDiagramEngine({ nodes: [{ id: "shape", kind: "node", x: 20, y: 30, width: 100, height: 40, rotation }] })
      const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), snap: { enabled: false } })
      const center = { x: 70, y: 50 }
      const start = rotatePoint({ x: center.x, y: 30 }, center, rotation)
      const end = rotatePoint({ x: center.x, y: 20 }, center, rotation)
      const opposite = rotatePoint({ x: center.x, y: 70 }, center, rotation)
      const depth = engine.getDiagnostics().undoDepth
      expect(controller.beginResizeHandle("shape", "n", { id: 1, point: start })).toBe(true)
      controller.pointerMove({ id: 1, point: end })
      callbacks[0]?.()
      expect(controller.getSnapshot().resizePreview).toMatchObject({ x: expect.any(Number), y: expect.any(Number), width: 100 })
      expect(controller.getSnapshot().resizePreview?.height).toBeCloseTo(50)
      controller.cancel()
      expect(engine.getScene().entities.nodesById.get("shape")).toMatchObject({ x: 20, y: 30, width: 100, height: 40 })
      expect(engine.getDiagnostics().undoDepth).toBe(depth)

      controller.beginResizeHandle("shape", "n", { id: 2, point: start })
      controller.pointerMove({ id: 2, point: end })
      callbacks[1]?.()
      const preview = controller.getPreviewGeometry("shape")!
      const resizedBounds = preview.unrotatedBounds!
      const resizedCenter = { x: resizedBounds.x + resizedBounds.width / 2, y: resizedBounds.y + resizedBounds.height / 2 }
      const oppositeAfter = rotatePoint({ x: resizedCenter.x, y: resizedBounds.y + resizedBounds.height }, resizedCenter, rotation)
      expect(oppositeAfter.x).toBeCloseTo(opposite.x)
      expect(oppositeAfter.y).toBeCloseTo(opposite.y)
      const previewEntry = controller.getSnapshot().resizePreview
      controller.pointerUp({ id: 2, point: end })
      expect(engine.getScene().entities.nodesById.get("shape")).toMatchObject({ ...previewEntry })
    }
  })

  it("snaps side resize and enforces the minimum size", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine({ nodes: [{ id: "shape", kind: "node", x: 0, y: 0, width: 100, height: 40 }] })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), snap: { gridSize: 10 } })
    controller.beginResizeHandle("shape", "e", { id: 1, point: { x: 100, y: 20 } })
    controller.pointerMove({ id: 1, point: { x: 113, y: 20 } })
    callbacks.shift()?.()
    expect(controller.getSnapshot().resizePreview).toMatchObject({ width: 110, height: 40 })
    controller.pointerMove({ id: 1, point: { x: 1, y: 20 } })
    callbacks.shift()?.()
    expect(controller.getSnapshot().resizePreview?.width).toBeGreaterThanOrEqual(8)
    controller.cancel()
  })

  it("keeps flipped side handles aligned to their projected local side", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine({ nodes: [{ id: "shape", kind: "node", x: 0, y: 0, width: 100, height: 40, flipX: true }] })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback), snap: { enabled: false } })
    expect(controller.beginResizeHandle("shape", "e", { id: 1, point: { x: 0, y: 20 } })).toBe(true)
    controller.pointerMove({ id: 1, point: { x: -20, y: 20 } })
    callbacks[0]?.()
    expect(controller.getSnapshot().resizePreview).toMatchObject({ x: -20, width: 120, height: 40 })
    controller.pointerUp({ id: 1, point: { x: -20, y: 20 } })
    const entity = engine.getScene().entities.nodesById.get("shape")!
    expect(entity).toMatchObject({ x: -20, width: 120, height: 40, flipX: true })
    expect(engine.getGeometrySnapshot("shape")?.bounds).toMatchObject({ x: -20, width: 120 })
  })

  it("supports dragging either edge endpoint and cancels without history changes", () => {
    for (const endpoint of ["source", "target"] as const) {
      const callbacks: Array<() => void> = []
      const engine = createDiagramEngine({
        edges: [{ id: "edge", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 0 } }, points: [{ x: 50, y: 10 }] }],
      })
      const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback) })
      const original = engine.getScene().entities.edgesById.get("edge")!
      engine.dispatch({ type: "setViewport", viewport: { x: 10 } })
      const historyDepth = engine.getDiagnostics().undoDepth
      expect(controller.beginEdgeEndpointHandle("edge", endpoint, { id: 1, point: { x: 0, y: 0 } })).toBe(true)
      controller.pointerMove({ id: 1, point: { x: 30, y: 40 } })
      callbacks[0]!()
      expect(controller.getPreviewGeometry("edge")?.path?.[endpoint === "source" ? 0 : 2]).toEqual({ x: 30, y: 40 })
      controller.cancel()
      expect(engine.getScene().entities.edgesById.get("edge")).toBe(original)
      expect(engine.getDiagnostics().undoDepth).toBe(historyDepth)
      expect(controller.getSnapshot().edgeEndpointPreview).toBeNull()
    }
  })

  it("maps resize-handle drag deltas through entity rotation", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine({
      nodes: [{ id: "n1", kind: "node", x: 0, y: 0, width: 100, height: 40, rotation: 90 }],
    })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback) })

    const anchorBefore = engine.getGeometrySnapshot("n1")?.corners?.[0]

    expect(controller.beginResizeHandle("n1", "se", { id: 1, point: { x: 30, y: 70 } })).toBe(true)
    controller.pointerMove({ id: 1, point: { x: 30, y: 90 } })
    callbacks[0]!()

    const preview = controller.getSnapshot().resizePreview
    expect(preview).toMatchObject({ id: "n1", width: 120, height: 40 })
    expect(preview?.x).toBeCloseTo(-10)
    expect(preview?.y).toBeCloseTo(10)
    controller.pointerUp({ id: 1, point: { x: 30, y: 90 } })
    expect(engine.getScene().entities.nodesById.get("n1")).toMatchObject({ width: 120, height: 40 })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBeCloseTo(-10)
    expect(engine.getScene().entities.nodesById.get("n1")?.y).toBeCloseTo(10)
    const anchorAfter = engine.getGeometrySnapshot("n1")?.corners?.[0]
    expect(anchorAfter?.x).toBeCloseTo(anchorBefore?.x ?? 0)
    expect(anchorAfter?.y).toBeCloseTo(anchorBefore?.y ?? 0)
  })

  it("previews and commits group resize as one history entry", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine({
      nodes: [
        { id: "n1", kind: "node", x: 0, y: 0, width: 100, height: 50 },
        { id: "n2", kind: "node", x: 200, y: 50, width: 100, height: 50 },
      ],
      selection: { ids: ["n1", "n2"], primaryId: "n1" },
    })
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback) })

    expect(controller.beginResizeSelectionHandle("se", { id: 1, point: { x: 300, y: 100 } })).toBe(true)
    controller.pointerMove({ id: 1, point: { x: 360, y: 120 } })
    callbacks[0]!()

    expect(controller.getSnapshot().resizePreviewEntries).toEqual([
      { id: "n1", x: 0, y: 0, width: 120, height: 60 },
      { id: "n2", x: 240, y: 60, width: 120, height: 60 },
    ])
    expect(controller.getPreviewGeometry("n2")?.bounds).toEqual({ x: 240, y: 60, width: 120, height: 60 })
    expect(engine.getScene().entities.nodesById.get("n2")).toMatchObject({ x: 200, y: 50, width: 100, height: 50 })

    controller.pointerUp({ id: 1, point: { x: 360, y: 120 } })
    expect(engine.getScene().entities.nodesById.get("n2")).toMatchObject({ x: 240, y: 60, width: 120, height: 60 })
    expect(controller.getCommitCount()).toBe(1)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n2")).toMatchObject({ x: 200, y: 50, width: 100, height: 50 })

    controller.beginResizeSelectionHandle("se", { id: 2, point: { x: 300, y: 100 }, altKey: true })
    controller.pointerMove({ id: 2, point: { x: 360, y: 120 }, altKey: true })
    callbacks[1]?.()
    const centeredEntries = controller.getSnapshot().resizePreviewEntries
    const allBounds = centeredEntries.map((entry) => ({ x: entry.x!, y: entry.y!, width: entry.width!, height: entry.height! }))
    const left = Math.min(...allBounds.map((bounds) => bounds.x)), top = Math.min(...allBounds.map((bounds) => bounds.y))
    const right = Math.max(...allBounds.map((bounds) => bounds.x + bounds.width)), bottom = Math.max(...allBounds.map((bounds) => bounds.y + bounds.height))
    expect({ x: left, y: top, width: right - left, height: bottom - top }).toEqual({ x: -30, y: -10, width: 360, height: 120 })
    expect(left + (right - left) / 2).toBe(150)
    expect(top + (bottom - top) / 2).toBe(50)
    controller.pointerUp({ id: 2, point: { x: 360, y: 120 }, altKey: true })
    expect(engine.getScene().entities.nodesById.get("n2")).toMatchObject({ x: 210, y: 50, width: 120, height: 60 })
  })

  it("selects groups with strict containment marquee by default", () => {
    const callbacks: Array<() => void> = []
    const engine = createDiagramEngine(scene)
    const controller = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callbacks.push(callback) })

    controller.pointerDown({ id: 1, point: { x: -20, y: -20 } })
    controller.pointerMove({ id: 1, point: { x: 190, y: 150 } })
    callbacks[0]!()

    expect(controller.getSnapshot().marquee).toEqual({ x: -20, y: -20, width: 210, height: 170 })

    controller.pointerUp({ id: 1, point: { x: 190, y: 150 } })

    expect(engine.getScene().selection.ids).toEqual(["n1", "s1", "t1"])
    expect(engine.getScene().selection.primaryId).toBe("n1")
    expect(engine.getScene().selection.ids).not.toContain("e1")
    expect(engine.getScene().selection.ids).not.toContain("p1")
  })

  it("can opt into intersecting marquee selection", () => {
    const engine = createDiagramEngine(scene)
    const controller = createDiagramInteractionController(engine, { marqueeMode: "intersect" })

    controller.pointerDown({ id: 1, point: { x: -20, y: -20 } })
    controller.pointerMove({ id: 1, point: { x: 190, y: 150 } })
    controller.pointerUp({ id: 1, point: { x: 190, y: 150 } })

    expect(engine.getScene().selection.ids).toContain("e1")
  })

  it("drags the existing group selection when pointer starts on a selected entity", () => {
    const engine = createDiagramEngine(scene)
    const controller = createDiagramInteractionController(engine)

    engine.dispatch({ type: "setSelection", selection: { ids: ["n1", "n2"], primaryId: "n1" } })
    controller.pointerDown({ id: 1, point: { x: 20, y: 20 } })
    controller.pointerMove({ id: 1, point: { x: 40, y: 30 } })
    controller.pointerUp({ id: 1, point: { x: 40, y: 30 } })

    expect(engine.getScene().selection.ids).toEqual(["n1", "n2"])
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(20)
    expect(engine.getScene().entities.nodesById.get("n2")?.x).toBe(280)
  })

  it("covers editor must-have commands and helpers", () => {
    const engine = createDiagramEngine({
      ...scene,
      nodes: [
        { id: "n1", kind: "node", x: 0, y: 0, width: 100, height: 60, portIds: ["p1"] },
        { id: "n2", kind: "node", x: 260, y: 0, width: 100, height: 60, portIds: ["p2"], metadata: { locked: true } },
      ],
      edges: [
        { id: "e1", kind: "edge", source: { kind: "port", portId: "p1" }, target: { kind: "port", portId: "p2" }, points: [{ x: 150, y: 30 }] },
      ],
      shapes: [
        { id: "s1", kind: "shape", shape: "rect", x: 120, y: 80, width: 50, height: 40, metadata: { layerRole: "background" } },
      ],
    })

    expect(engine.canUndo()).toBe(false)
    expect(engine.canMove(["n1"])).toBe(true)
    expect(engine.canMove(["n2"])).toBe(false)

    engine.dispatch({ type: "resizeEntities", entries: [{ id: "n1", width: 120, height: 80 }] })
    expect(engine.getScene().entities.nodesById.get("n1")).toMatchObject({ width: 120, height: 80 })
    expect(engine.getScene().entities.portsById.get("p1")).toMatchObject({ x: 120, y: 40 })
    expect(engine.getScene().entities.edgesById.get("e1")?.points?.[0]).toEqual({ x: 150, y: 30 })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n1")).toMatchObject({ width: 100, height: 60 })
    expect(engine.getScene().entities.portsById.get("p1")).toMatchObject({ x: 100, y: 30 })
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.portsById.get("p1")).toMatchObject({ x: 120, y: 40 })

    engine.dispatch({ type: "insertEdgeWaypoint", id: "e1", index: 1, point: { x: 180, y: 60 } })
    expect(engine.getScene().entities.edgesById.get("e1")?.points).toHaveLength(2)
    engine.dispatch({ type: "moveEdgeWaypoint", id: "e1", index: 0, point: { x: 140, y: 20 } })
    expect(engine.getScene().entities.edgesById.get("e1")?.points?.[0]).toEqual({ x: 140, y: 20 })
    engine.dispatch({ type: "removeEdgeWaypoint", id: "e1", index: 1 })
    expect(engine.getScene().entities.edgesById.get("e1")?.points).toHaveLength(1)

    engine.dispatch({ type: "setSelection", selection: { ids: ["n1"], primaryId: "n1" } })
    const exported = engine.exportSelection()
    expect(exported.nodes.map((node) => node.id)).toEqual(["n1"])
    expect(exported.ports.map((port) => port.id)).toEqual(["p1"])

    engine.duplicateSelection({ x: 30, y: 30 })
    expect(engine.getScene().selection.ids[0]).toMatch(/^n1-copy-/)
    expect(engine.canUndo()).toBe(true)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.size).toBe(2)
    engine.importClipboard(exported, { x: 48, y: 0 })
    expect(engine.getScene().entities.nodesById.size).toBe(3)

    engine.dispatch({ type: "setSelection", selection: { ids: ["n1"], primaryId: "n1" } })
    engine.dispatch({ type: "keyboard", command: "nudge-right", options: { shiftKey: true, largeStep: 25 } })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(25)
    engine.dispatch({ type: "keyboard", command: "escape" })
    expect(engine.getScene().selection.ids).toEqual([])

    engine.dispatch({ type: "setLayer", ids: ["n1"], layer: "controls", layerRole: "foreground" })
    expect(engine.getScene().entities.nodesById.get("n1")?.metadata).toMatchObject({ layer: "controls", layerRole: "foreground" })
    expect(engine.getRenderOrder()[0]).toBe("s1")
    engine.dispatch({ type: "bringToFront", ids: ["s1"] })
    expect(engine.getScene().order.shapeIds.at(-1)).toBe("s1")

    engine.fitSelection()
    const fittedSelection = engine.getScene().viewport
    expect(fittedSelection.width * fittedSelection.zoom).toBeCloseTo(500)
    expect(fittedSelection.height * fittedSelection.zoom).toBeCloseTo(300)
    engine.fitScene()
    const fittedScene = engine.getScene().viewport
    expect(fittedScene.width).toBeGreaterThan(100)
    expect(fittedScene.width * fittedScene.zoom).toBeCloseTo(500)
    expect(fittedScene.height * fittedScene.zoom).toBeCloseTo(300)

    engine.queryVisible({ x: -100, y: -100, width: 800, height: 400 })
    engine.hitTest({ x: 10, y: 10 })
    expect(engine.getDiagnostics()).toMatchObject({ visibleQueryCount: 1, hitTestCount: 1 })
  })

  it("moves selected ids through z-order in the expected direction", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "n1", kind: "node", x: 0, y: 0, width: 20, height: 20 },
        { id: "n2", kind: "node", x: 0, y: 0, width: 20, height: 20 },
        { id: "n3", kind: "node", x: 0, y: 0, width: 20, height: 20 },
      ],
      shapes: [{ id: "s1", kind: "shape", shape: "rect", x: 0, y: 0, width: 20, height: 20 }],
      texts: [{ id: "t1", kind: "text", x: 0, y: 0, text: "Label" }],
    })

    engine.dispatch({ type: "bringForward", ids: ["n1"] })
    expect(engine.getScene().order.nodeIds).toEqual(["n2", "n1", "n3"])
    engine.dispatch({ type: "bringForward", ids: ["n1"] })
    expect(engine.getScene().order.nodeIds).toEqual(["n2", "n3", "n1"])
    engine.dispatch({ type: "sendBackward", ids: ["n1"] })
    expect(engine.getScene().order.nodeIds).toEqual(["n2", "n1", "n3"])

    engine.dispatch({ type: "bringToFront", ids: ["s1"] })
    expect(engine.getScene().entities.shapesById.get("s1")?.metadata).toMatchObject({ zIndex: 1 })
    expect(engine.queryVisible({ x: -10, y: -10, width: 40, height: 40 }).at(-1)).toBe("s1")
    engine.dispatch({ type: "sendToBack", ids: ["t1"] })
    expect(engine.queryVisible({ x: -10, y: -10, width: 40, height: 40 })[0]).toBe("t1")
  })

  it("rotates and aligns entities through core commands", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "n1", kind: "node", x: 40, y: 30, width: 40, height: 20 },
        { id: "n2", kind: "node", x: 100, y: 80, width: 20, height: 20 },
        { id: "locked", kind: "node", x: 160, y: 120, width: 20, height: 20, metadata: { locked: true } },
      ],
      texts: [{ id: "t1", kind: "text", x: 10, y: 10, width: 40, height: 12, text: "Label" }],
    })

    engine.dispatch({ type: "rotateEntities", entries: [{ id: "n1", rotation: 390 }, { id: "locked", rotation: 45 }] })
    expect(engine.getScene().entities.nodesById.get("n1")?.rotation).toBe(30)
    expect(engine.getScene().entities.nodesById.get("locked")?.rotation).toBeUndefined()
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.rotation).toBe(0)
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.nodesById.get("n1")?.rotation).toBe(30)
    engine.dispatch({ type: "undo" })

    engine.dispatch({ type: "alignEntities", ids: ["n1", "n2", "t1"], edge: "left" })
    expect(engine.getScene().entities.nodesById.get("n1")?.x).toBe(10)
    expect(engine.getScene().entities.nodesById.get("n2")?.x).toBe(10)
    expect(engine.getScene().entities.textsById.get("t1")?.x).toBe(10)
    engine.dispatch({ type: "alignEntities", ids: ["n1", "n2"], edge: "bottom" })
    expect(engine.getScene().entities.nodesById.get("n1")?.y).toBe(80)
    expect(engine.getScene().entities.nodesById.get("n2")?.y).toBe(80)
  })

  it("rotates free straight edges around their center and preserves selection through undo and redo", () => {
    const engine = createDiagramEngine({
      edges: [
        { id: "free-edge", kind: "edge", source: { kind: "point", point: { x: 20, y: 40 } }, target: { kind: "point", point: { x: 120, y: 40 } } },
        { id: "locked-edge", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 10, y: 0 } }, metadata: { locked: true } },
        { id: "readonly-edge", kind: "edge", source: { kind: "point", point: { x: 0, y: 10 } }, target: { kind: "point", point: { x: 10, y: 10 } }, metadata: { readOnly: true } },
      ],
      selection: { ids: ["free-edge"], primaryId: "free-edge" },
    })
    expect(engine.canRotate()).toBe(true)
    expect(engine.canRotate(["locked-edge"])).toBe(false)
    expect(engine.canRotate(["readonly-edge"])).toBe(false)
    expect(engine.dispatch({ type: "rotateEntities", entries: [{ id: "free-edge", rotation: 90 }] }).changed).toBe(true)
    expect(engine.getScene().entities.edgesById.get("free-edge")).toMatchObject({
      source: { kind: "point", point: { x: 70, y: -10 } },
      target: { kind: "point", point: { x: 70, y: 90 } },
      rotation: 90,
    })
    expect(engine.getScene().selection).toEqual({ ids: ["free-edge"], primaryId: "free-edge" })
    expect(engine.getGeometrySnapshot("free-edge")?.bounds).toEqual({ x: 70, y: -10, width: 0, height: 100 })
    const rotated = engine.getScene().entities.edgesById.get("free-edge")
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.get("free-edge")?.source).toEqual({ kind: "point", point: { x: 20, y: 40 } })
    expect(engine.getScene().selection).toEqual({ ids: ["free-edge"], primaryId: "free-edge" })
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.edgesById.get("free-edge")).toEqual(rotated)
    expect(engine.getScene().selection).toEqual({ ids: ["free-edge"], primaryId: "free-edge" })
  })

  it("rotates free multi-waypoint routes deterministically and keeps connected references attached", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "host", kind: "node", x: 200, y: 0, width: 20, height: 20, portIds: ["port"] }],
      ports: [{ id: "port", kind: "port", nodeId: "host", x: 0, y: 10 }],
      edges: [
        { id: "routed", kind: "edge", source: { kind: "point", point: { x: 20, y: 40 } }, target: { kind: "point", point: { x: 120, y: 40 } }, points: [{ x: 40, y: 80 }, { x: 80, y: 100 }] },
        { id: "connected", kind: "edge", source: { kind: "port", portId: "port" }, target: { kind: "point", point: { x: 140, y: 10 } }, points: [{ x: 160, y: 30 }] },
      ],
      groups: [{ id: "connected-group", kind: "group", childIds: ["host", "connected"] }],
    })
    expect(engine.canRotate(["routed"])).toBe(true)
    expect(engine.canRotate(["connected"])).toBe(false)
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "routed", rotation: 90 }] })
    expect(engine.getScene().entities.edgesById.get("routed")).toMatchObject({
      source: { kind: "point", point: { x: 100, y: 20 } },
      target: { kind: "point", point: { x: 100, y: 120 } },
      points: [{ x: 60, y: 40 }, { x: 40, y: 80 }],
    })
    const connectedBefore = engine.getScene().entities.edgesById.get("connected")!
    expect(engine.dispatch({ type: "rotateEntities", entries: [{ id: "connected", rotation: 90 }] }).changed).toBe(false)
    expect(engine.getScene().entities.edgesById.get("connected")).toEqual(connectedBefore)
    expect(engine.dispatch({ type: "rotateEntities", entries: [{ id: "connected-group", rotation: 90 }] }).changed).toBe(true)
    expect(engine.getScene().entities.edgesById.get("connected")?.source).toEqual(connectedBefore.source)
    expect(engine.getGeometrySnapshot("connected")?.path?.[0]).toEqual(engine.getGeometrySnapshot("port")?.point)
  })

  it("rotates a selected group around its shared bounds center and supports both quarter-turn directions", () => {
    const createEngine = () => {
      const engine = createDiagramEngine({
        nodes: [{ id: "n", kind: "node", x: 0, y: 0, width: 20, height: 10 }],
        shapes: [{ id: "s", kind: "shape", shape: "rect", x: 30, y: 0, width: 10, height: 20 }],
      })
      engine.dispatch({ type: "groupEntities", id: "g", ids: ["n", "s"] })
      return engine
    }
    const clockwise = createEngine()
    expect(clockwise.canRotate()).toBe(true)
    const ids = [clockwise.getScene().entities.nodesById.get("n")?.id, clockwise.getScene().entities.shapesById.get("s")?.id]
    const localNode = clockwise.getScene().entities.nodesById.get("n")
    const localShape = clockwise.getScene().entities.shapesById.get("s")
    clockwise.dispatch({ type: "rotateEntities", entries: [{ id: "g", rotation: 90 }] })
    expect(clockwise.getScene().entities.nodesById.get("n")).toEqual(localNode)
    expect(clockwise.getScene().entities.shapesById.get("s")).toEqual(localShape)
    expect(clockwise.getScene().entities.groupsById.get("g")?.rotation).toBe(90)
    expect(clockwise.getGeometrySnapshot("n")?.bounds).toEqual({ x: 20, y: -10, width: 10, height: 20 })
    expect(clockwise.getGeometrySnapshot("g")?.bounds).toEqual({ x: 10, y: -10, width: 20, height: 40 })
    clockwise.dispatch({ type: "undo" })
    expect(clockwise.getScene().entities.nodesById.get("n")).toMatchObject({ x: 0, y: 0 })
    expect(clockwise.getScene().entities.nodesById.get("n")?.rotation).toBeUndefined()
    expect(clockwise.getScene().entities.shapesById.get("s")).toMatchObject({ x: 30, y: 0 })
    expect(clockwise.getScene().entities.shapesById.get("s")?.rotation).toBeUndefined()
    clockwise.dispatch({ type: "redo" })
    expect(clockwise.getScene().entities.nodesById.get("n")).toEqual(localNode)
    expect([clockwise.getScene().entities.nodesById.get("n")?.id, clockwise.getScene().entities.shapesById.get("s")?.id]).toEqual(ids)

    const counterClockwise = createEngine()
    counterClockwise.dispatch({ type: "rotateEntities", entries: [{ id: "g", rotation: -90 }] })
    expect(counterClockwise.getScene().entities.nodesById.get("n")).toEqual(localNode)
    expect(counterClockwise.getScene().entities.shapesById.get("s")).toEqual(localShape)
    const counterBounds = counterClockwise.getGeometrySnapshot("n")!.bounds
    expect(counterBounds.x).toBeCloseTo(10, 8)
    expect(counterBounds.y).toBeCloseTo(10, 8)
    expect(counterBounds.width).toBeCloseTo(10, 8)
    expect(counterBounds.height).toBeCloseTo(20, 8)
  })

  it("rotates mixed groupable entities and preserves connections, serialization, and IDs through undo/redo", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "node", kind: "node", x: 0, y: 0, width: 10, height: 10, portIds: ["port"] }],
      ports: [{ id: "port", kind: "port", nodeId: "node", x: 0, y: 0 }],
      shapes: [{ id: "shape", kind: "shape", shape: "line", x: 20, y: 0, width: 10, height: 10 }],
      texts: [{ id: "text", kind: "text", x: 0, y: 20, width: 10, height: 10, text: "T" }],
      tables: [{ id: "table", kind: "table", x: 20, y: 20, width: 10, height: 10, rowCount: 1, columnCount: 1 }],
      edges: [{ id: "edge", kind: "edge", source: { kind: "port", portId: "port" }, target: { kind: "point", point: { x: 25, y: 25 } }, points: [{ x: 15, y: 15 }] }],
      groups: [{ id: "group", kind: "group", childIds: ["node", "shape", "text", "table", "edge"] }],
      selection: { ids: ["group"], primaryId: "group" },
    })
    expect(engine.canRotate()).toBe(true)
    const idOrder = ["node", "shape", "text", "table", "edge", "port"]
    engine.dispatch({ type: "rotateEntities", entries: [{ id: "group", rotation: 90 }] })
    expect(engine.getScene().entities.nodesById.get("node")).toMatchObject({ x: 20, y: 0, rotation: 90 })
    expect(engine.getScene().entities.shapesById.get("shape")).toMatchObject({ x: 20, y: 20, rotation: 90 })
    expect(engine.getScene().entities.textsById.get("text")).toMatchObject({ x: 0, y: 0, rotation: 90 })
    expect(engine.getScene().entities.tablesById.get("table")).toMatchObject({ x: 0, y: 20, rotation: 90 })
    expect(engine.getGeometrySnapshot("port")?.point?.x).toBeCloseTo(30)
    expect(engine.getGeometrySnapshot("port")?.point?.y).toBeCloseTo(0)
    expect(engine.getScene().entities.edgesById.get("edge")?.source).toEqual({ kind: "port", portId: "port" })
    const edgePath = engine.getGeometrySnapshot("edge")?.path
    expect(edgePath?.[0]?.x).toBeCloseTo(30)
    expect(edgePath?.[0]?.y).toBeCloseTo(0)
    expect(edgePath?.[1]).toEqual({ x: 15, y: 15 })
    expect(edgePath?.[2]).toEqual({ x: 5, y: 25 })
    expect(engine.getGeometrySnapshot("table")?.rotation).toBe(90)
    const restored = createDiagramEngine(deserializeScene(engine.serialize()))
    expect(restored.getScene().entities.groupsById.get("group")?.rotation).toBe(90)
    expect(restored.getScene().entities.tablesById.get("table")?.rotation).toBe(90)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.groupsById.get("group")?.rotation).toBeUndefined()
    expect(engine.getScene().entities.edgesById.get("edge")?.points).toEqual([{ x: 15, y: 15 }])
    engine.dispatch({ type: "redo" })
    expect([
      engine.getScene().entities.nodesById.get("node")?.id,
      engine.getScene().entities.shapesById.get("shape")?.id,
      engine.getScene().entities.textsById.get("text")?.id,
      engine.getScene().entities.tablesById.get("table")?.id,
      engine.getScene().entities.edgesById.get("edge")?.id,
      engine.getScene().entities.portsById.get("port")?.id,
    ]).toEqual(idOrder)
    expect(engine.getGeometrySnapshot("group")?.bounds).toEqual(restored.getGeometrySnapshot("group")?.bounds)
  })

  it("reflects a node around its own center and preserves attached ports and edge identity", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "n", kind: "node", x: 10, y: 20, width: 100, height: 40, portIds: ["p"] }],
      ports: [{ id: "p", kind: "port", nodeId: "n", x: 10, y: 5 }],
      edges: [{ id: "e", kind: "edge", source: { kind: "port", portId: "p" }, target: { kind: "point", point: { x: 180, y: 25 } }, points: [{ x: 120, y: 10 }] }],
      selection: { ids: ["n"], primaryId: "n" },
    })
    const originalPort = engine.getGeometrySnapshot("p")?.point
    const originalScene = engine.serialize()
    engine.dispatch({ type: "flipEntities", axis: "horizontal" })
    expect(engine.getScene().entities.nodesById.get("n")).toMatchObject({ id: "n", x: 10, y: 20, flipX: true })
    expect(engine.getGeometrySnapshot("p")?.point).toEqual({ x: 100, y: 25 })
    expect(engine.getScene().entities.edgesById.get("e")?.source).toEqual({ kind: "port", portId: "p" })
    expect(engine.getGeometrySnapshot("e")?.path?.[0]).toEqual({ x: 100, y: 25 })
    engine.dispatch({ type: "flipEntities", ids: ["n"], axis: "vertical" })
    expect(engine.getScene().entities.nodesById.get("n")).toMatchObject({ flipX: true, flipY: true })
    expect(engine.getGeometrySnapshot("p")?.point).toEqual({ x: 100, y: 55 })
    const restored = createDiagramEngine(deserializeScene(engine.serialize()))
    expect(restored.getScene().entities.nodesById.get("n")).toMatchObject({ flipX: true, flipY: true })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n")).toMatchObject({ flipX: true, flipY: undefined })
    engine.dispatch({ type: "undo" })
    expect(engine.serialize()).toEqual(originalScene)
    expect(engine.getGeometrySnapshot("p")?.point).toEqual(originalPort)
    engine.dispatch({ type: "redo" })
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.nodesById.get("n")).toMatchObject({ flipX: true, flipY: true })
  })

  it("reflects mixed grouped selections around their common center and serializes the transforms", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "n", kind: "node", x: 0, y: 0, width: 20, height: 20 }],
      shapes: [{ id: "s", kind: "shape", shape: "line", x: 40, y: 0, width: 10, height: 20 }],
      texts: [{ id: "t", kind: "text", x: 0, y: 40, width: 20, height: 10, text: "label" }],
      tables: [{ id: "table", kind: "table", x: 30, y: 40, width: 20, height: 10, rowCount: 1, columnCount: 1 }],
      edges: [{ id: "e", kind: "edge", source: { kind: "point", point: { x: 10, y: 10 } }, target: { kind: "point", point: { x: 50, y: 50 } }, points: [{ x: 30, y: 30 }] }],
      groups: [{ id: "g", kind: "group", childIds: ["n", "s", "t", "table", "e"] }],
      selection: { ids: ["g"], primaryId: "g" },
    })
    const identity = [
      engine.getScene().entities.nodesById.get("n"),
      engine.getScene().entities.shapesById.get("s"),
      engine.getScene().entities.textsById.get("t"),
      engine.getScene().entities.tablesById.get("table"),
      engine.getScene().entities.edgesById.get("e"),
    ].map((entity) => entity?.id)
    engine.dispatch({ type: "flipEntities", axis: "horizontal" })
    expect(engine.getScene().entities.groupsById.get("g")).toMatchObject({ flipX: true })
    expect(engine.getScene().entities.nodesById.get("n")).toMatchObject({ x: 0 })
    expect(engine.getScene().entities.shapesById.get("s")).toMatchObject({ x: 40 })
    expect(engine.getScene().entities.textsById.get("t")).toMatchObject({ x: 0 })
    expect(engine.getScene().entities.tablesById.get("table")).toMatchObject({ x: 30 })
    expect(engine.getGeometrySnapshot("e")?.path).toEqual([{ x: 40, y: 10 }, { x: 20, y: 30 }, { x: 0, y: 50 }])
    engine.dispatch({ type: "flipEntities", ids: ["g"], axis: "vertical" })
    expect(engine.getScene().entities.groupsById.get("g")).toMatchObject({ flipX: true, flipY: true })
    expect(engine.getScene().entities.nodesById.get("n")).toMatchObject({ x: 0, y: 0 })
    const loaded = createDiagramEngine(deserializeScene(engine.serialize()))
    expect(loaded.getScene().entities.groupsById.get("g")).toMatchObject({ flipX: true, flipY: true })
    expect(loaded.getScene().entities.nodesById.get("n")).toMatchObject({ x: 0, y: 0 })
    expect(loaded.getScene().entities.shapesById.get("s")).toMatchObject({ x: 40 })
    expect(loaded.getScene().entities.textsById.get("t")).toMatchObject({ x: 0 })
    expect(loaded.getScene().entities.tablesById.get("table")).toMatchObject({ x: 30 })
    expect(loaded.getScene().entities.edgesById.get("e")?.points).toEqual(engine.getScene().entities.edgesById.get("e")?.points)
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "undo" })
    expect(engine.serialize()).toMatchObject({ nodes: [{ id: "n", x: 0 }], shapes: [{ id: "s", x: 40 }], texts: [{ id: "t", x: 0 }], tables: [{ id: "table", x: 30 }] })
    engine.dispatch({ type: "redo" })
    engine.dispatch({ type: "redo" })
    expect([
      engine.getScene().entities.nodesById.get("n")?.id,
      engine.getScene().entities.shapesById.get("s")?.id,
      engine.getScene().entities.textsById.get("t")?.id,
      engine.getScene().entities.tablesById.get("table")?.id,
      engine.getScene().entities.edgesById.get("e")?.id,
    ]).toEqual(identity)
  })

  it("honors constraints for locked and non-deletable entities", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "locked", kind: "node", x: 0, y: 0, width: 20, height: 20, metadata: { locked: true } },
        { id: "fixed", kind: "node", x: 40, y: 0, width: 20, height: 20, metadata: { nonDeletable: true } },
      ],
    })

    engine.dispatch({ type: "moveNode", id: "locked", delta: { x: 10, y: 0 } })
    expect(engine.getScene().entities.nodesById.get("locked")?.x).toBe(0)
    expect(engine.canDelete(["fixed"])).toBe(false)

    engine.dispatch({ type: "setSelection", selection: { ids: ["locked", "fixed"], primaryId: "locked" } })
    engine.dispatch({ type: "deleteSelection" })
    expect(engine.getScene().entities.nodesById.has("locked")).toBe(true)
    expect(engine.getScene().entities.nodesById.has("fixed")).toBe(true)
  })

  it("snaps to ports, alignment, angles, and grid", () => {
    const engine = createDiagramEngine(scene)

    expect(engine.snapPoint({ x: 101, y: 31 }, { radius: 8 }).source).toBe("port")
    expect(engine.snapPoint({ x: 50, y: 200 }, { radius: 3 }).source).toBe("alignment")
    expect(engine.snapPoint({ x: 50, y: 100 }, { radius: 3, excludeIds: new Set(["n1"]) }).snapped).toBe(false)
    expect(engine.snapPoint({ x: 10, y: 7 }, { angleConstraint: 45 }).source).toBe("angle")
    expect(engine.snapPoint({ x: 13, y: 17 }, { gridSize: 10 })).toEqual({ point: { x: 10, y: 20 }, snapped: true, source: "grid" })
  })

  it("returns deterministic indexed snap candidates with screen tolerance and segment geometry", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "center-node", kind: "node", x: 45, y: -5, width: 10, height: 10 }],
      edges: [
        { id: "horizontal", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 0 } } },
        { id: "vertical", kind: "edge", source: { kind: "point", point: { x: 50, y: -50 } }, target: { kind: "point", point: { x: 50, y: 50 } } },
      ],
      viewport: { x: 0, y: 0, width: 200, height: 100, zoom: 2 },
    })
    const point = { x: 50.5, y: 1 }
    const options = { tolerancePx: 10, kinds: ["endpoint", "midpoint", "center", "intersection", "nearest", "perpendicular"] as const, origin: { x: 50, y: 40 } }
    const candidates = engine.getSnapCandidates(point, options)
    expect(candidates).toEqual(engine.getSnapCandidates(point, options))
    expect(candidates[0]).toMatchObject({ kind: "intersection", targetId: "horizontal|vertical", point: { x: 50, y: 0 } })
    expect(candidates.some((candidate) => candidate.kind === "midpoint" && candidate.targetId === "horizontal")).toBe(true)
    expect(candidates.some((candidate) => candidate.kind === "center" && candidate.targetId === "center-node")).toBe(true)
    expect(candidates.some((candidate) => candidate.kind === "nearest" && candidate.targetId === "horizontal")).toBe(true)
    expect(candidates.some((candidate) => candidate.kind === "perpendicular" && candidate.targetId === "horizontal")).toBe(true)
    expect(candidates.every((candidate) => candidate.distancePx <= 10)).toBe(true)
    const snapped = engine.snapPoint(point, { tolerancePx: 10, kinds: ["intersection"] })
    expect(snapped).toMatchObject({ point: { x: 50, y: 0 }, source: "intersection", targetId: "horizontal|vertical" })
    expect(engine.getSnapCandidates({ x: 10.5, y: 11 }, { tolerancePx: 10, gridSize: 10, kinds: ["grid"] })[0]).toMatchObject({ kind: "grid", point: { x: 10, y: 10 } })
  })

  it("constrains angular snapping relative to a caller origin", () => {
    const engine = createDiagramEngine({ viewport: { x: 0, y: 0, width: 100, height: 100, zoom: 1 } })
    const result = engine.snapPoint({ x: 30, y: 40 }, { kinds: [], origin: { x: 10, y: 10 }, angleIncrement: 90 })
    expect(result.source).toBe("angle")
    expect(result.point.x).toBeCloseTo(10)
    expect(result.point.y).toBeCloseTo(10 + Math.hypot(20, 30))
  })

  it("returns structured scene validation issues without throwing", () => {
    expect(validateDiagramScene({ nodes: [{ id: "bad-node", kind: "node", x: Number.NaN, y: 0, width: 20, height: 20 }] })).toMatchObject([
      { code: "invalid-geometry", severity: "error", entityIds: ["bad-node"] },
    ])
    expect(validateDiagramScene({ nodes: [{ id: "ok", kind: "node", x: 0, y: 0, width: 20, height: 20 }] })).toEqual([])
  })

  it("creates validated line shapes through the undoable command API", () => {
    const engine = createDiagramEngine()
    const line = { id: "line", kind: "shape" as const, shape: "line", x: 5, y: 8, width: 30, height: 12 }
    expect(engine.dispatch({ type: "createShape", shape: line }).changed).toBe(true)
    expect(engine.getScene().entities.shapesById.get("line")).toEqual(line)
    expect(engine.dispatch({ type: "undo" }).changed).toBe(true)
    expect(engine.getScene().entities.shapesById.has("line")).toBe(false)
    expect(engine.dispatch({ type: "redo" }).changed).toBe(true)
    expect(engine.getScene().entities.shapesById.get("line")).toEqual(line)
    expect(engine.dispatch({ type: "createShape", shape: { ...line, id: "bad", x: Number.NaN } }).changed).toBe(false)
  })

  it("applies configured grid snapping to resize preview and commit", () => {
    const engine = createDiagramEngine({ shapes: [{ id: "shape", kind: "shape", shape: "rect", x: 0, y: 0, width: 100, height: 50 }] })
    const frames: Array<() => void> = []
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => frames.push(callback), snap: { gridSize: 10 } })
    interaction.beginResizeHandle("shape", "se", { id: 1, point: { x: 100, y: 50 } })
    interaction.pointerMove({ id: 1, point: { x: 127, y: 72 } })
    frames.shift()?.()
    expect(interaction.getSnapshot().resizePreview).toMatchObject({ width: 130, height: 70 })
    interaction.pointerUp({ id: 1, point: { x: 127, y: 72 } })
    expect(engine.getScene().entities.shapesById.get("shape")).toMatchObject({ width: 130, height: 70 })
  })

  it("applies polar constraints to selection preview and commit and cancels numeric input cleanly", () => {
    const engine = createDiagramEngine({ nodes: [{ id: "n", kind: "node", x: 0, y: 0, width: 20, height: 20 }] })
    const frames: Array<() => void> = []
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => frames.push(callback), snap: { enabled: false, angleIncrement: 45 } })
    interaction.pointerDown({ id: 1, point: { x: 10, y: 10 } })
    const revision = engine.getDocumentRevision()
    const undoDepth = engine.getDiagnostics().undoDepth
    interaction.pointerMove({ id: 1, point: { x: 50, y: 30 } })
    frames.shift()?.()
    expect(interaction.getSnapshot().constraint).toMatchObject({ kind: "angle", angle: 45 })
    expect(interaction.getSnapshot().previewDelta?.x).toBeCloseTo(interaction.getSnapshot().previewDelta?.y ?? 0)
    interaction.setDynamicInput({ dx: 100, dy: 0 })
    interaction.cancelDynamicInput()
    expect(engine.getDocumentRevision()).toBe(revision)
    expect(engine.getScene().entities.nodesById.get("n")?.x).toBe(0)
    expect(engine.getDiagnostics().undoDepth).toBe(undoDepth)
  })

  it("creates orthogonal connectors with stable local routes and snaps endpoint ports", () => {
    const route = routeOrthogonalConnector({ x: 0, y: 0 }, { x: 100, y: 40 }, { terminalLead: 12 })
    expect(route.firstAxis).toBe("horizontal")
    expect(route.path).toEqual([{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 88, y: 0 }, { x: 88, y: 40 }, { x: 100, y: 40 }])
    expect(route.diagnostics).toEqual([])
    const engine = createDiagramEngine({
      nodes: [
        { id: "a", kind: "node", x: 0, y: 0, width: 20, height: 20, portIds: ["pa"] },
        { id: "b", kind: "node", x: 100, y: 0, width: 20, height: 20, portIds: ["pb"] },
      ],
      ports: [
        { id: "pa", kind: "port", nodeId: "a", x: 20, y: 10 },
        { id: "pb", kind: "port", nodeId: "b", x: 0, y: 10 },
      ],
    })
    const frames: Array<() => void> = []
    const interaction = createDiagramInteractionController(engine, {
      scheduleFrame: (callback) => frames.push(callback),
      snap: { tolerancePx: 8, kinds: ["port"], snapToPorts: true },
    })
    expect(interaction.beginEdgeCreation("a", { id: 1, point: { x: 20, y: 10 } })).toBe(false)
    expect(interaction.beginEdgeCreation("invalid-route", { id: 1, point: { x: 20, y: 10 } }, { terminalLead: -1 })).toBe(false)
    expect(interaction.beginEdgeCreation("new-edge", { id: 1, point: { x: 20, y: 10 } }, { terminalLead: 8 })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 100, y: 10 } })
    frames.shift()?.()
    const preview = interaction.getSnapshot().edgeCreationPreview!
    expect(preview.source).toEqual({ kind: "port", portId: "pa" })
    expect(preview.target).toEqual({ kind: "port", portId: "pb" })
    interaction.pointerUp({ id: 1, point: { x: 100, y: 10 } })
    expect(engine.getScene().entities.edgesById.get("new-edge")).toMatchObject({ source: preview.source, target: preview.target, points: preview.points })
    expect(engine.canUndo()).toBe(true)
  })

  it("routes around inflated obstacles deterministically and keeps waypoint order", () => {
    const options = { terminalLead: 8, clearance: 6, obstacles: [{ id: "device", bounds: { x: 80, y: -20, width: 40, height: 40 } }] }
    const route = routeOrthogonalConnector({ x: 0, y: 0 }, { x: 200, y: 0 }, options)
    expect(route.diagnostics).toEqual([])
    expect(route.path).toEqual(routeOrthogonalConnector({ x: 0, y: 0 }, { x: 200, y: 0 }, options).path)
    expect(route.path.some((point) => point.y <= -26 || point.y >= 26)).toBe(true)
    expect(route.points).toEqual(route.path.slice(1, -1))
    const detourY = route.path.find((point) => Math.abs(point.y) >= 26)!.y
    const crossingAware = routeOrthogonalConnector({ x: 0, y: 0 }, { x: 200, y: 0 }, {
      ...options,
      existingRoutes: [{ id: "existing-wire", points: [{ x: 100, y: detourY - 10 }, { x: 100, y: detourY + 10 }] }],
    })
    expect(crossingAware.path).not.toEqual(route.path)
    const constrained = routeOrthogonalConnector({ x: 0, y: 0 }, { x: 200, y: 0 }, {
      ...options,
      waypoints: [{ x: 50, y: 60 }, { x: 150, y: 60 }],
    })
    expect(constrained.diagnostics).toEqual([])
    expect(constrained.path.indexOf(constrained.path.find((point) => point.x === 50 && point.y === 60)!)).toBeLessThan(constrained.path.indexOf(constrained.path.find((point) => point.x === 150 && point.y === 60)!))
    const directional = routeOrthogonalConnector({ x: 0, y: 0 }, { x: 100, y: 0 }, { terminalLead: 10, sourceDirection: "east", targetDirection: "west" })
    expect(directional.path.slice(0, 2)).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }])
    expect(directional.path.slice(-2)).toEqual([{ x: 110, y: 0 }, { x: 100, y: 0 }])
  })

  it("reroutes opted-in automatic edges when obstacles move and leaves legacy routes fixed", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "block", kind: "node", x: 80, y: -20, width: 40, height: 40 },
        { id: "far", kind: "node", x: 1000, y: 1000, width: 40, height: 40 },
      ],
      edges: [
        { id: "auto", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 200, y: 0 } }, routing: { mode: "auto", clearance: 6, terminalLead: 8 } },
        { id: "manual", kind: "edge", source: { kind: "point", point: { x: 0, y: 100 } }, target: { kind: "point", point: { x: 200, y: 100 } }, points: [{ x: 100, y: 130 }] },
      ],
    })
    const before = engine.getGeometrySnapshot("auto")!.path!
    expect(before.some((point) => Math.abs(point.y) >= 26)).toBe(true)
    expect(engine.serialize().edges.find((edge) => edge.id === "auto")?.points).toEqual(before.slice(1, -1))
    const autoVersion = engine.getEntityVersion("auto")
    engine.dispatch({ type: "moveEntities", ids: ["far"], delta: { x: 20, y: 20 } })
    expect(engine.getEntityVersion("auto")).toBe(autoVersion)
    expect(engine.getGeometrySnapshot("auto")?.path).toEqual(before)
    engine.dispatch({ type: "moveEntities", ids: ["block"], delta: { x: 0, y: 100 } })
    expect(engine.getGeometrySnapshot("auto")!.path).not.toEqual(before)
    expect(engine.getGeometrySnapshot("auto")!.path).toEqual([{ x: 0, y: 0 }, { x: 200, y: 0 }])
    expect(engine.serialize().edges.find((edge) => edge.id === "auto")?.points).toEqual(engine.getGeometrySnapshot("auto")!.path!.slice(1, -1))
    expect(engine.getGeometrySnapshot("manual")!.path).toEqual([{ x: 0, y: 100 }, { x: 100, y: 130 }, { x: 200, y: 100 }])
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("auto")!.path).toEqual(before)

    const drawEngine = createDiagramEngine({ nodes: [{ id: "obstacle", kind: "node", x: 80, y: -20, width: 40, height: 40 }] })
    const draw = createDiagramInteractionController(drawEngine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(draw.beginEdgeCreation("new-auto", { id: 2, point: { x: 0, y: 0 } }, { mode: "auto", clearance: 6, terminalLead: 8 })).toBe(true)
    draw.pointerMove({ id: 2, point: { x: 200, y: 0 } })
    const preview = draw.getSnapshot().edgeCreationPreview!
    draw.pointerUp({ id: 2, point: { x: 200, y: 0 } })
    expect(drawEngine.getScene().entities.edgesById.get("new-auto")?.routing).toMatchObject({ mode: "auto", clearance: 6 })
    expect(drawEngine.getGeometrySnapshot("new-auto")?.path).toEqual(preview.path)

    const previewEngine = createDiagramEngine({
      nodes: [{ id: "moving-block", kind: "node", x: 80, y: -20, width: 40, height: 40 }],
      edges: [{ id: "preview-auto", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 200, y: 0 } }, routing: { mode: "auto", clearance: 6, terminalLead: 8 } }],
    })
    previewEngine.dispatch({ type: "setSelection", selection: { ids: ["moving-block"], primaryId: "moving-block" } })
    const previewInteraction = createDiagramInteractionController(previewEngine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    const original = previewEngine.serialize()
    previewInteraction.pointerDown({ id: 3, point: { x: 90, y: 0 } })
    previewInteraction.pointerMove({ id: 3, point: { x: 90, y: 100 } })
    const movedPreview = previewInteraction.getPreviewGeometry("preview-auto")!
    expect(movedPreview.path).toEqual([{ x: 0, y: 0 }, { x: 200, y: 0 }])
    expect(previewEngine.serialize()).toEqual(original)
    previewInteraction.cancel()
    expect(previewEngine.serialize()).toEqual(original)
    previewInteraction.pointerDown({ id: 4, point: { x: 90, y: 0 } })
    previewInteraction.pointerMove({ id: 4, point: { x: 90, y: 100 } })
    const committedPreview = previewInteraction.getPreviewGeometry("preview-auto")!
    previewInteraction.pointerUp({ id: 4, point: { x: 90, y: 100 } })
    expect(previewEngine.getGeometrySnapshot("preview-auto")?.path).toEqual(committedPreview.path)

    const endpointEngine = createDiagramEngine({
      nodes: [{ id: "endpoint-block", kind: "node", x: 80, y: -20, width: 40, height: 40 }],
      edges: [{ id: "endpoint-auto", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 200, y: 0 } }, routing: { mode: "auto", clearance: 6, terminalLead: 8 } }],
    })
    const endpointInteraction = createDiagramInteractionController(endpointEngine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    const oldEndpointScene = endpointEngine.serialize()
    expect(endpointInteraction.beginEdgeEndpointHandle("endpoint-auto", "target", { id: 5, point: { x: 200, y: 0 } })).toBe(true)
    endpointInteraction.pointerMove({ id: 5, point: { x: 260, y: 0 } })
    const endpointPreview = endpointInteraction.getPreviewGeometry("endpoint-auto")!
    expect(endpointPreview.path?.at(-1)).toEqual({ x: 260, y: 0 })
    expect(endpointEngine.serialize()).toEqual(oldEndpointScene)
    endpointInteraction.pointerUp({ id: 5, point: { x: 260, y: 0 } })
    expect(endpointEngine.getGeometrySnapshot("endpoint-auto")?.path).toEqual(endpointPreview.path)
  })

  it("persists an auto-route segment drag as an undoable waypoint constraint", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "block", kind: "node", x: 80, y: -20, width: 40, height: 40 }],
      edges: [{ id: "auto", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 200, y: 0 } }, routing: { mode: "auto", clearance: 6, terminalLead: 8 } }],
    })
    const initialScene = engine.serialize()
    const initialPath = engine.getGeometrySnapshot("auto")!.path!
    const segmentIndex = initialPath.findIndex((point, index) => index > 0 && index < initialPath.length - 2 && point.y === initialPath[index + 1]?.y)
    const start = initialPath[segmentIndex]!, end = initialPath[segmentIndex + 1]!
    const midpoint = { x: (start.x + end.x) / 2, y: start.y }
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(interaction.beginEdgeSegmentHandle("auto", segmentIndex, { id: 1, point: midpoint })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: midpoint.x, y: midpoint.y - 20 } })
    const preview = interaction.getSnapshot().edgeSegmentPreview!
    expect(engine.serialize()).toEqual(initialScene)
    interaction.pointerUp({ id: 1, point: { x: midpoint.x, y: midpoint.y - 20 } })
    expect(engine.getScene().entities.edgesById.get("auto")?.routing?.waypoints).toEqual([{ x: 100, y: -46 }])
    expect(engine.getGeometrySnapshot("auto")?.path).toEqual(preview.path)
    const movedPath = engine.getGeometrySnapshot("auto")!.path!
    expect(movedPath.every((point, index) => index === 0 || point.x !== movedPath[index - 1]!.x || point.y !== movedPath[index - 1]!.y)).toBe(true)
    expect(movedPath.slice(1).every((point, index) => point.x === movedPath[index]!.x || point.y === movedPath[index]!.y)).toBe(true)
    const nextSegment = movedPath.reduce((best, point, index) => {
      const next = movedPath[index + 1]
      if (!next || point.y !== next.y || point.x === next.x) return best
      return best < 0 || Math.abs(next.x - point.x) > Math.abs(movedPath[best + 1]!.x - movedPath[best]!.x) ? index : best
    }, -1)
    const nextStart = movedPath[nextSegment]!, nextEnd = movedPath[nextSegment + 1]!
    const nextMidpoint = { x: (nextStart.x + nextEnd.x) / 2, y: nextStart.y }
    interaction.beginEdgeSegmentHandle("auto", nextSegment, { id: 4, point: nextMidpoint })
    interaction.pointerMove({ id: 4, point: { x: nextMidpoint.x, y: nextMidpoint.y + 10 } })
    const secondPreview = interaction.getSnapshot().edgeSegmentPreview!
    interaction.pointerUp({ id: 4, point: { x: nextMidpoint.x, y: nextMidpoint.y + 10 } })
    expect(engine.getScene().entities.edgesById.get("auto")?.routing?.waypoints).toHaveLength(1)
    expect(engine.getGeometrySnapshot("auto")?.path).toEqual(secondPreview.path)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.get("auto")?.routing?.waypoints).toEqual([{ x: 100, y: -46 }])
    expect(engine.getGeometrySnapshot("auto")?.path).toEqual(movedPath)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.get("auto")?.routing?.waypoints).toBeUndefined()
    expect(engine.getGeometrySnapshot("auto")?.path).toEqual(initialPath)
  })

  it("commits an auto connector segment drag with the preview route and moved endpoints", () => {
    const engine = createDiagramEngine({ edges: [{ id: "edge", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 80, y: 80 } }, routing: { mode: "auto", terminalLead: 12, clearance: 8, maxRouteBends: 2 } }] })
    const initialPath = engine.getGeometrySnapshot("edge")!.path!
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(engine.getGeometrySnapshot("edge")?.path?.slice(1).every((point, index, rest) => {
      const previous = index === 0 ? engine.getGeometrySnapshot("edge")!.path![0]! : rest[index - 1]!
      return point.x === previous.x || point.y === previous.y
    })).toBe(true)
    expect(interaction.beginEdgeSegmentHandle("edge", 0, { id: 1, point: { x: 34, y: 0 } })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 34, y: 25 } })
    const preview = interaction.getSnapshot().edgeSegmentPreview!
    expect(preview.path.slice(1).every((point, index) => point.x === preview.path[index]!.x || point.y === preview.path[index]!.y)).toBe(true)
    interaction.pointerUp({ id: 1, point: { x: 34, y: 25 } })
    const committed = engine.getGeometrySnapshot("edge")!.path!
    expect(committed).toEqual(preview.path)
    expect(committed.slice(1).every((point, index) => point.x === committed[index]!.x || point.y === committed[index]!.y)).toBe(true)
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    expect(engine.getConnectorRenderGeometry({ cornerRadius: 6 }).find((item) => item.id === "edge")?.commands.some((command) => command.kind === "quadraticTo" || command.kind === "cubicTo")).toBe(true)
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("edge")?.path).toEqual(initialPath)
  })

  it("reports no-route for an auto segment drag that exceeds the route-wide bend limit", () => {
    const engine = createDiagramEngine({ edges: [{ id: "limited", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 80, y: 80 } }, routing: { mode: "auto", terminalLead: 12, clearance: 8, maxRouteBends: 2 } }] })
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(interaction.beginEdgeSegmentHandle("limited", 0, { id: 1, point: { x: 34, y: 0 } })).toBe(true)
    engine.dispatch({ type: "updateEdgeRouting", id: "limited", routing: { ...engine.getScene().entities.edgesById.get("limited")!.routing!, maxRouteBends: 1 } })
    const initial = engine.serialize()
    const undoDepth = engine.getDiagnostics().undoDepth
    interaction.pointerMove({ id: 1, point: { x: 34, y: 25 } })
    const preview = interaction.getSnapshot().edgeSegmentPreview!
    expect(preview.diagnostics).toEqual([expect.objectContaining({ code: "no-route" })])
    expect(preview.path).toEqual([])
    expect(interaction.pointerUp({ id: 1, point: { x: 34, y: 25 } })).toMatchObject({ status: "no-route", diagnostics: [expect.objectContaining({ code: "no-route" })] })
    expect(engine.serialize()).toEqual(initial)
    expect(engine.getDiagnostics().undoDepth).toBe(undoDepth)
  })

  it("rejects dragging the terminal segment attached to a port", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "host", kind: "node", x: 0, y: 0, width: 20, height: 20, portIds: ["port"] }],
      ports: [{ id: "port", kind: "port", nodeId: "host", x: 20, y: 10 }],
      edges: [{ id: "attached-auto", kind: "edge", source: { kind: "port", portId: "port" }, target: { kind: "point", point: { x: 150, y: 10 } }, routing: { mode: "auto", terminalLead: 12, maxRouteBends: 2 } }],
    })
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(interaction.beginEdgeSegmentHandle("attached-auto", 0, { id: 1, point: { x: 80, y: 10 } })).toBe(false)
  })

  it("uses a port-only screen tolerance consistently across viewport zoom levels", () => {
    for (const zoom of [0.5, 1, 2]) {
      const engine = createDiagramEngine({
        nodes: [{ id: "host", kind: "node", x: 100, y: 0, width: 10, height: 10, portIds: ["port"] }],
        ports: [{ id: "port", kind: "port", nodeId: "host", x: 0, y: 0 }],
        viewport: { x: 0, y: 0, width: 300, height: 200, zoom },
      })
      const interaction = createDiagramInteractionController(engine, {
        scheduleFrame: (callback) => callback(),
        snap: { kinds: ["port"], tolerancePx: 2, portTolerancePx: 8 },
      })
      const inside = { x: 100, y: 7 / zoom }
      expect(interaction.beginEdgeCreation(`inside-${zoom}`, { id: 1, point: { x: 0, y: 0 } })).toBe(true)
      interaction.pointerMove({ id: 1, point: inside })
      expect(interaction.getSnapshot().edgeCreationPreview?.target).toEqual({ kind: "port", portId: "port" })
      interaction.cancel()

      const outside = { x: 100, y: 9 / zoom }
      expect(interaction.beginEdgeCreation(`outside-${zoom}`, { id: 2, point: { x: 0, y: 0 } })).toBe(true)
      interaction.pointerMove({ id: 2, point: outside })
      expect(interaction.getSnapshot().edgeCreationPreview?.target).toEqual({ kind: "point", point: outside })
      interaction.cancel()
    }
  })

  it("applies portTolerancePx only to ports and preserves legacy tolerance fallback", () => {
    const edgeEngine = createDiagramEngine({
      shapes: [{ id: "reference", kind: "shape", shape: "line", x: 96, y: 0, width: 8, height: 0 }],
      nodes: [{ id: "host", kind: "node", x: 200, y: 0, width: 10, height: 10, portIds: ["port"] }],
      ports: [{ id: "port", kind: "port", nodeId: "host", x: 0, y: 0 }],
    })
    const edgeInteraction = createDiagramInteractionController(edgeEngine, {
      snap: { kinds: ["port", "endpoint"], tolerancePx: 2, portTolerancePx: 12 },
      scheduleFrame: (callback) => callback(),
    })
    edgeInteraction.beginEdgeCreation("endpoint-outside", { id: 1, point: { x: 0, y: 0 } })
    edgeInteraction.pointerMove({ id: 1, point: { x: 100, y: 0 } })
    expect(edgeInteraction.getSnapshot().edgeCreationPreview?.target).toEqual({ kind: "point", point: { x: 100, y: 0 } })

    const makeLegacyEngine = () => createDiagramEngine({
      nodes: [{ id: "legacy-host", kind: "node", x: 100, y: 0, width: 10, height: 10, portIds: ["legacy-port"] }],
      ports: [{ id: "legacy-port", kind: "port", nodeId: "legacy-host", x: 0, y: 0 }],
    })
    const legacy = createDiagramInteractionController(makeLegacyEngine(), {
      snap: { kinds: ["port"], tolerancePx: 8 },
      scheduleFrame: (callback) => callback(),
    })
    legacy.beginEdgeCreation("legacy-edge", { id: 1, point: { x: 0, y: 0 } })
    legacy.pointerMove({ id: 1, point: { x: 100, y: 7 } })
    expect(legacy.getSnapshot().edgeCreationPreview?.target).toEqual({ kind: "port", portId: "legacy-port" })
  })

  it("uses stable port selection for preview and commit and honors snapToPorts=false", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "z-host", kind: "node", x: 100, y: 5, width: 10, height: 10, portIds: ["z-port"] },
        { id: "a-host", kind: "node", x: 100, y: -5, width: 10, height: 10, portIds: ["a-port"] },
      ],
      ports: [
        { id: "z-port", kind: "port", nodeId: "z-host", x: 0, y: 0 },
        { id: "a-port", kind: "port", nodeId: "a-host", x: 0, y: 0 },
      ],
    })
    const interaction = createDiagramInteractionController(engine, {
      snap: { kinds: ["port"], tolerancePx: 2, portTolerancePx: 8 },
      scheduleFrame: (callback) => callback(),
    })
    interaction.beginEdgeCreation("tie-edge", { id: 1, point: { x: 0, y: 0 } })
    interaction.pointerMove({ id: 1, point: { x: 100, y: 0 } })
    const preview = interaction.getSnapshot().edgeCreationPreview!
    expect(preview.target).toEqual({ kind: "port", portId: "a-port" })
    interaction.pointerUp({ id: 1, point: { x: 100, y: 0 } })
    expect(engine.getScene().entities.edgesById.get("tie-edge")?.target).toEqual(preview.target)

    const disabledEngine = createDiagramEngine({
      nodes: [{ id: "disabled-host", kind: "node", x: 100, y: 0, width: 10, height: 10, portIds: ["disabled-port"] }],
      ports: [{ id: "disabled-port", kind: "port", nodeId: "disabled-host", x: 0, y: 0 }],
    })
    const disabled = createDiagramInteractionController(disabledEngine, {
      snap: { kinds: ["port"], tolerancePx: 2, portTolerancePx: 12, snapToPorts: false },
      scheduleFrame: (callback) => callback(),
    })
    disabled.beginEdgeCreation("disabled-edge", { id: 1, point: { x: 0, y: 0 } })
    disabled.pointerMove({ id: 1, point: { x: 100, y: 5 } })
    expect(disabled.getSnapshot().edgeCreationPreview?.target).toEqual({ kind: "point", point: { x: 100, y: 5 } })
    disabled.pointerUp({ id: 1, point: { x: 100, y: 5 } })
    expect(disabledEngine.getScene().entities.edgesById.get("disabled-edge")?.target).toEqual({ kind: "point", point: { x: 100, y: 5 } })
  })

  it("previews and commits a snapped free line as one undoable shape command", () => {
    const engine = createDiagramEngine({ viewport: { x: 0, y: 0, width: 200, height: 100, zoom: 1 } })
    const frames: Array<() => void> = []
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => frames.push(callback), snap: { enabled: false, angleIncrement: 90 } })
    expect(interaction.beginLineCreation("line", { id: 1, point: { x: 10, y: 10 } })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 40, y: 20 } })
    frames.shift()?.()
    const preview = interaction.getSnapshot().shapeCreationPreview
    expect(preview).toMatchObject({ id: "line", shape: "line", height: 0, flipY: false })
    expect(preview?.width).toBeCloseTo(Math.hypot(30, 10))
    expect(engine.getScene().entities.shapesById.size).toBe(0)
    interaction.pointerUp({ id: 1, point: { x: 40, y: 20 } })
    expect(engine.getScene().entities.shapesById.get("line")).toEqual(preview)
    expect(engine.canUndo()).toBe(true)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.shapesById.has("line")).toBe(false)
  })

  it("reattaches an endpoint to a snapped port only in explicit connector mode", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "owner", kind: "node", x: 140, y: -10, width: 20, height: 20, portIds: ["port"] },
        { id: "neighbor", kind: "node", x: 148, y: -10, width: 20, height: 20, portIds: ["neighbor-port"] },
      ],
      ports: [
        { id: "port", kind: "port", nodeId: "owner", x: 10, y: 10 },
        { id: "neighbor-port", kind: "port", nodeId: "neighbor", x: 10, y: 10 },
      ],
      edges: [{ id: "edge", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 0 } } }],
    })
    const frames: Array<() => void> = []
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => frames.push(callback), snap: { kinds: ["port"], endpointMode: "reattach", tolerancePx: 8 } })
    expect(interaction.beginEdgeEndpointHandle("edge", "target", { id: 1, point: { x: 100, y: 0 } })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 150, y: 0 } })
    frames.shift()?.()
    expect(interaction.getSnapshot().edgeEndpointPreview?.connection).toEqual({ kind: "port", portId: "port" })
    interaction.pointerMove({ id: 1, point: { x: 156, y: 0 } })
    frames.shift()?.()
    expect(interaction.getSnapshot().edgeEndpointPreview?.connection).toEqual({ kind: "port", portId: "port" })
    interaction.pointerMove({ id: 1, point: { x: 164, y: 0 } })
    frames.shift()?.()
    expect(interaction.getSnapshot().edgeEndpointPreview?.connection).toEqual({ kind: "port", portId: "neighbor-port" })
    interaction.pointerUp({ id: 1, point: { x: 164, y: 0 } })
    expect(engine.getScene().entities.edgesById.get("edge")?.target).toEqual({ kind: "port", portId: "neighbor-port" })
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.get("edge")?.target).toEqual({ kind: "point", point: { x: 100, y: 0 } })
  })

  it("supports finite dynamic input and confirms one undoable drag", () => {
    const engine = createDiagramEngine({ nodes: [{ id: "n", kind: "node", x: 0, y: 0, width: 20, height: 20 }] })
    const frames: Array<() => void> = []
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => frames.push(callback), snap: { enabled: false } })
    interaction.pointerDown({ id: 1, point: { x: 10, y: 10 } })
    const historyDepth = engine.getDiagnostics().undoDepth
    expect(interaction.getSnapshot().tool).toBe("drag-selection")
    expect(interaction.setDynamicInput({ dx: 35, dy: 15 })).toBe(true)
    expect(interaction.getSnapshot().dynamicInput).toMatchObject({ x: 45, y: 25, dx: 35, dy: 15 })
    expect(interaction.getPreviewGeometry("n")?.bounds).toMatchObject({ x: 35, y: 15 })
    expect(interaction.setDynamicInput({ x: Number.NaN })).toBe(false)
    expect(interaction.confirmDynamicInput()).toBe(true)
    expect(engine.getScene().entities.nodesById.get("n")).toMatchObject({ x: 35, y: 15 })
    expect(engine.getDiagnostics().undoDepth).toBe(historyDepth + 1)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.nodesById.get("n")).toMatchObject({ x: 0, y: 0 })
  })

  it("builds click-to-place free paths with transient preview and atomic history", () => {
    const engine = createDiagramEngine()
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: true, snapToPorts: true }, scheduleFrame: (callback) => callback() })
    expect(interaction.beginPathCreation("path", { id: 1, point: { x: 10, y: 10 } })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 30, y: 10 } })
    expect(interaction.getSnapshot().pathCreationPreview).toMatchObject({ vertices: [{ x: 10, y: 10 }], current: { x: 30, y: 10 } })
    interaction.pointerDown({ id: 1, point: { x: 30, y: 10 } })
    interaction.pointerUp({ id: 1, point: { x: 30, y: 10 } })
    interaction.pointerMove({ id: 1, point: { x: 30, y: 40 } })
    interaction.pointerDown({ id: 1, point: { x: 30, y: 40 } })
    interaction.pointerUp({ id: 1, point: { x: 30, y: 40 }, clickCount: 2 })
    const path = engine.getScene().entities.shapesById.get("path")
    expect(path?.points).toEqual([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 30 }])
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.shapesById.has("path")).toBe(false)
    engine.dispatch({ type: "redo" })
    expect(engine.getGeometrySnapshot("path")?.path).toEqual([{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 40 }])
    expect(engine.dispatch({ type: "removePathVertex", id: "path", index: 0 }).changed).toBe(false)
    expect(interaction.beginPathVertexHandle("path", 1, { id: 2, point: { x: 30, y: 10 } })).toBe(true)
    interaction.pointerMove({ id: 2, point: { x: 35, y: 12 } })
    expect(interaction.getPreviewGeometry("path")?.path?.[1]).toEqual({ x: 35, y: 12 })
    interaction.pointerUp({ id: 2, point: { x: 35, y: 12 } })
    expect(engine.getGeometrySnapshot("path")?.path?.[1]).toEqual({ x: 35, y: 12 })
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("path")?.path?.[1]).toEqual({ x: 30, y: 10 })
  })

  it("cardinal-locks a two-point path endpoint with live Shift and preserves compatible snaps", () => {
    const createLine = () => createDiagramEngine({
      shapes: [{ id: "line", kind: "shape", shape: "line", x: 10, y: 10, width: 100, height: 100, points: [{ x: 0, y: 0 }, { x: 100, y: 100 }] }],
      viewport: { x: 0, y: 0, width: 500, height: 500, zoom: 1 },
    })
    const scheduleFrame = (callback: () => void) => callback()

    const held = createLine()
    const heldInteraction = createDiagramInteractionController(held, { snap: { enabled: false }, scheduleFrame })
    expect(heldInteraction.beginPathVertexHandle("line", 1, { id: 1, point: { x: 110, y: 110 }, shiftKey: true })).toBe(true)
    heldInteraction.pointerMove({ id: 1, point: { x: 125, y: 100 }, shiftKey: true })
    const heldPreview = heldInteraction.getSnapshot().pathVertexPreview!.point
    expect(heldPreview.x).toBeCloseTo(10 + Math.hypot(115, 90))
    expect(heldPreview.y).toBe(10)
    heldInteraction.pointerUp({ id: 1, point: { x: 125, y: 100 }, shiftKey: true })
    expect(held.getGeometrySnapshot("line")?.path?.[1]).toEqual(heldPreview)
    expect(held.getDiagnostics().undoDepth).toBe(1)

    const toggled = createLine()
    const toggledInteraction = createDiagramInteractionController(toggled, { snap: { enabled: false }, scheduleFrame })
    toggledInteraction.beginPathVertexHandle("line", 1, { id: 2, point: { x: 110, y: 110 } })
    toggledInteraction.pointerMove({ id: 2, point: { x: 125, y: 100 } })
    expect(toggledInteraction.getSnapshot().pathVertexPreview?.point).toEqual({ x: 125, y: 100 })
    toggledInteraction.pointerMove({ id: 2, point: { x: 125, y: 100 }, shiftKey: true })
    expect(toggledInteraction.getSnapshot().pathVertexPreview?.point.y).toBe(10)
    const constrained = toggledInteraction.getSnapshot().pathVertexPreview!.point
    toggledInteraction.pointerMove({ id: 2, point: { x: 125, y: 100 }, shiftKey: false })
    expect(toggledInteraction.getSnapshot().pathVertexPreview?.point).toEqual({ x: 125, y: 100 })
    toggledInteraction.pointerUp({ id: 2, point: { x: 125, y: 100 }, shiftKey: false })
    expect(toggled.getGeometrySnapshot("line")?.path?.[1]).toEqual({ x: 125, y: 100 })
    expect(constrained.y).toBe(10)

    const vertical = createDiagramEngine({ shapes: [{ id: "line", kind: "shape", shape: "line", x: 10, y: 10, width: 100, height: 200, points: [{ x: 0, y: 0 }, { x: 100, y: 200 }] }] })
    const verticalInteraction = createDiagramInteractionController(vertical, { snap: { enabled: false }, scheduleFrame })
    verticalInteraction.beginPathVertexHandle("line", 1, { id: 3, point: { x: 110, y: 210 }, shiftKey: true })
    verticalInteraction.pointerMove({ id: 3, point: { x: 100, y: 225 }, shiftKey: true })
    const verticalPreview = verticalInteraction.getSnapshot().pathVertexPreview!.point
    expect(verticalPreview.x).toBe(10)
    expect(verticalPreview.y).toBeCloseTo(10 + Math.hypot(90, 215))
    verticalInteraction.pointerUp({ id: 3, point: { x: 100, y: 225 }, shiftKey: true })
    expect(vertical.getGeometrySnapshot("line")?.path?.[1]).toEqual(verticalPreview)

    const sourceEnd = createLine()
    const sourceInteraction = createDiagramInteractionController(sourceEnd, { snap: { enabled: false }, scheduleFrame })
    sourceInteraction.beginPathVertexHandle("line", 0, { id: 4, point: { x: 10, y: 10 }, shiftKey: true })
    sourceInteraction.pointerMove({ id: 4, point: { x: 0, y: 100 }, shiftKey: true })
    const sourcePreview = sourceInteraction.getSnapshot().pathVertexPreview!.point
    expect(sourcePreview.y).toBe(110)
    sourceInteraction.pointerUp({ id: 4, point: { x: 0, y: 100 }, shiftKey: true })
    expect(sourceEnd.getGeometrySnapshot("line")?.path?.[0]).toEqual(sourcePreview)
  })

  it("keeps grid and object snapping on the Shift-locked path endpoint axis", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "snap-owner", kind: "node", x: 154, y: 8, width: 4, height: 4, portIds: ["snap-port"] }],
      ports: [{ id: "snap-port", kind: "port", nodeId: "snap-owner", x: 1, y: 2 }],
      shapes: [{ id: "line", kind: "shape", shape: "line", x: 10, y: 10, width: 100, height: 100, points: [{ x: 0, y: 0 }, { x: 100, y: 100 }] }],
    })
    const interaction = createDiagramInteractionController(engine, { snap: { gridSize: 10, tolerancePx: 8, snapToPorts: true, snapToAlignment: false }, scheduleFrame: (callback) => callback() })
    interaction.beginPathVertexHandle("line", 1, { id: 1, point: { x: 110, y: 110 }, shiftKey: true })
    interaction.pointerMove({ id: 1, point: { x: 125, y: 100 }, shiftKey: true })
    const preview = interaction.getSnapshot().pathVertexPreview!.point
    expect(preview).toEqual({ x: 155, y: 10 })
    expect(interaction.getSnapshot().snapResult?.source).toBe("port")
    interaction.pointerUp({ id: 1, point: { x: 125, y: 100 }, shiftKey: true })
    expect(engine.getGeometrySnapshot("line")?.path?.[1]).toEqual(preview)
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("line")?.path?.[1]).toEqual({ x: 110, y: 110 })

    const gridEngine = createDiagramEngine({ shapes: [{ id: "grid-line", kind: "shape", shape: "line", x: 10, y: 10, width: 100, height: 100, points: [{ x: 0, y: 0 }, { x: 100, y: 100 }] }] })
    const gridInteraction = createDiagramInteractionController(gridEngine, { snap: { gridSize: 10, snapToPorts: false, snapToAlignment: false }, scheduleFrame: (callback) => callback() })
    gridInteraction.beginPathVertexHandle("grid-line", 1, { id: 2, point: { x: 110, y: 110 }, shiftKey: true })
    gridInteraction.pointerMove({ id: 2, point: { x: 124, y: 100 }, shiftKey: true })
    const gridPreview = gridInteraction.getSnapshot().pathVertexPreview!.point
    expect(gridPreview.y).toBe(10)
    expect(gridPreview.x % 10).toBe(0)
    expect(gridInteraction.getSnapshot().snapResult?.source).toBe("grid")
    gridInteraction.pointerUp({ id: 2, point: { x: 124, y: 100 }, shiftKey: true })
    expect(gridEngine.getGeometrySnapshot("grid-line")?.path?.[1]).toEqual(gridPreview)
  })

  it("locks click-to-place path segments to a live Shift cardinal from the last vertex", () => {
    const engine = createDiagramEngine()
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(interaction.beginPathCreation("shift-path", { id: 1, point: { x: 10, y: 10 } })).toBe(true)

    interaction.pointerMove({ id: 1, point: { x: 30, y: 20 }, shiftKey: true })
    expect(interaction.getSnapshot().pathCreationPreview?.current?.x).toBeCloseTo(10 + Math.hypot(20, 10))
    expect(interaction.getSnapshot().pathCreationPreview?.current?.y).toBe(10)
    interaction.pointerDown({ id: 1, point: { x: 30, y: 20 }, shiftKey: true })
    interaction.pointerUp({ id: 1, point: { x: 30, y: 20 }, shiftKey: true })
    const firstEndX = 10 + Math.hypot(20, 10)
    expect(interaction.getSnapshot().pathCreationPreview?.vertices).toEqual([{ x: 10, y: 10 }, { x: firstEndX, y: 10 }])

    // The next segment uses its newly committed vertex as the angle origin.
    interaction.pointerMove({ id: 1, point: { x: 40, y: 40 }, shiftKey: true })
    expect(interaction.getSnapshot().pathCreationPreview?.current?.x).toBe(firstEndX)
    expect(interaction.getSnapshot().pathCreationPreview?.current?.y).toBeCloseTo(10 + Math.hypot(40 - firstEndX, 30))
    // Releasing Shift immediately restores the unsnapped preview.
    interaction.pointerMove({ id: 1, point: { x: 40, y: 45 }, shiftKey: false })
    expect(interaction.getSnapshot().pathCreationPreview?.current).toEqual({ x: 40, y: 45 })
    interaction.pointerDown({ id: 1, point: { x: 40, y: 45 }, shiftKey: false })
    interaction.pointerUp({ id: 1, point: { x: 40, y: 45 }, shiftKey: false, clickCount: 2 })

    expect(engine.getGeometrySnapshot("shift-path")?.path).toEqual([{ x: 10, y: 10 }, { x: firstEndX, y: 10 }, { x: 40, y: 45 }])
    expect(engine.getDiagnostics().undoDepth).toBe(1)
  })

  it("re-latches Shift after release and Enter finishes only confirmed path vertices", () => {
    const engine = createDiagramEngine()
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    interaction.beginPathCreation("enter-path", { id: 1, point: { x: 0, y: 0 } })
    interaction.pointerMove({ id: 1, point: { x: 20, y: 10 }, shiftKey: true })
    expect(interaction.getSnapshot().pathCreationPreview?.current?.x).toBeCloseTo(Math.hypot(20, 10))
    expect(interaction.getSnapshot().pathCreationPreview?.current?.y).toBe(0)
    interaction.pointerMove({ id: 1, point: { x: 20, y: 10 }, shiftKey: false })
    expect(interaction.getSnapshot().pathCreationPreview?.current).toEqual({ x: 20, y: 10 })
    interaction.pointerDown({ id: 1, point: { x: 20, y: 10 }, shiftKey: false })
    interaction.pointerUp({ id: 1, point: { x: 20, y: 10 }, shiftKey: false })
    interaction.pointerMove({ id: 1, point: { x: 10, y: 30 }, shiftKey: true })
    expect(interaction.getSnapshot().pathCreationPreview?.current?.x).toBe(20)
    expect(interaction.getSnapshot().pathCreationPreview?.current?.y).toBeCloseTo(10 + Math.hypot(10, 20))
    interaction.pointerMove({ id: 1, point: { x: 10, y: 30 }, shiftKey: false })
    expect(interaction.confirmDynamicInput()).toBe(true)
    expect(engine.getGeometrySnapshot("enter-path")?.path).toEqual([{ x: 0, y: 0 }, { x: 20, y: 10 }])
  })

  it("uses the same Shift-constrained endpoint for click-to-place lines and their commit", () => {
    const engine = createDiagramEngine()
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    interaction.beginPathCreation("click-line", { id: 1, point: { x: 5, y: 5 } }, "line")
    interaction.pointerMove({ id: 1, point: { x: 20, y: 15 }, shiftKey: true })
    const preview = interaction.getSnapshot().pathCreationPreview!
    expect(preview.current.y).toBe(5)
    interaction.pointerDown({ id: 1, point: { x: 20, y: 15 }, shiftKey: true })
    interaction.pointerUp({ id: 1, point: { x: 20, y: 15 }, shiftKey: true })
    expect(engine.getGeometrySnapshot("click-line")?.path).toEqual([preview.vertices[0], preview.current])
    expect(engine.getDiagnostics().undoDepth).toBe(1)
  })

  it("routes a two-click connector through pointer-created bends and preserves port attachments", () => {
    const engine = createDiagramEngine({ nodes: [
      { id: "a", kind: "node", x: 0, y: 0, width: 20, height: 20 },
      { id: "b", kind: "node", x: 100, y: 90, width: 20, height: 20 },
    ], ports: [
      { id: "pa", kind: "port", nodeId: "a", x: 20, y: 10 },
      { id: "pb", kind: "port", nodeId: "b", x: 0, y: 10 },
    ] })
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: true, snapToPorts: true }, scheduleFrame: (callback) => callback() })
    expect(interaction.beginEdgePathCreation("wire", { id: 1, point: { x: 20, y: 10 } })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 50, y: 10 } })
    interaction.pointerMove({ id: 1, point: { x: 50, y: 40 } })
    interaction.pointerMove({ id: 1, point: { x: 50, y: 60 } })
    interaction.pointerDown({ id: 1, point: { x: 100, y: 100 } })
    const previewPath = interaction.getSnapshot().edgeCreationPreview!.path
    interaction.pointerUp({ id: 1, point: { x: 100, y: 100 } })
    expect(engine.getScene().entities.edgesById.get("wire")).toMatchObject({ source: { kind: "port", portId: "pa" }, target: { kind: "port", portId: "pb" }, points: previewPath.slice(1, -1) })
    expect(engine.getGeometrySnapshot("wire")?.path).toEqual(previewPath)
    expect(engine.getScene().entities.edgesById.get("wire")?.points?.length).toBeGreaterThan(0)
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.has("wire")).toBe(false)
  })

  it("finishes a two-click free connector at the second canvas click", () => {
    const engine = createDiagramEngine()
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { enabled: false } })
    interaction.beginEdgePathCreation("two-click-wire", { id: 31, point: { x: 0, y: 0 } }, { strategy: "simple", terminalLead: 0 })
    interaction.pointerUp({ id: 31, point: { x: 0, y: 0 }, clickCount: 1 })
    expect(engine.getScene().entities.edgesById.has("two-click-wire")).toBe(false)
    interaction.pointerMove({ id: 31, point: { x: 40, y: 0 } })
    interaction.pointerDown({ id: 31, point: { x: 40, y: 0 } })
    interaction.pointerUp({ id: 31, point: { x: 40, y: 0 }, clickCount: 1 })
    const edge = engine.getScene().entities.edgesById.get("two-click-wire")!
    expect(edge.target).toEqual({ kind: "point", point: { x: 40, y: 0 } })
    expect(edge.routing?.waypoints).toEqual([])
    expect(engine.getGeometrySnapshot("two-click-wire")?.path).toEqual([{ x: 0, y: 0 }, { x: 40, y: 0 }])
  })

  it("keeps the click-created connector straight until a deliberate turn and retains the fixed first stub", () => {
    const engine = createDiagramEngine()
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { enabled: false } })
    interaction.beginEdgePathCreation("trajectory-wire", { id: 32, point: { x: 0, y: 0 } }, { strategy: "simple", terminalLead: 0 })
    interaction.pointerMove({ id: 32, point: { x: 120, y: 0 } })
    expect(interaction.getSnapshot().edgeCreationPreview?.path).toEqual([{ x: 0, y: 0 }, { x: 120, y: 0 }])
    interaction.pointerMove({ id: 32, point: { x: 120, y: 7 } })
    expect(interaction.getSnapshot().edgeCreationPreview?.path).toEqual([{ x: 0, y: 0 }, { x: 120, y: 0 }])
    interaction.pointerMove({ id: 32, point: { x: 120, y: 12 } })
    expect(interaction.getSnapshot().edgeCreationPreview?.path).toEqual([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 12 }])
    interaction.pointerMove({ id: 32, point: { x: 120, y: 40 } })
    expect(interaction.getSnapshot().edgeCreationPreview?.path).toEqual([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 40 }])
    interaction.pointerMove({ id: 32, point: { x: 140, y: 40 } })
    expect(interaction.getSnapshot().edgeCreationPreview?.path).toEqual([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 40 }, { x: 140, y: 40 }])
    interaction.cancel()
  })

  it("applies Shift to connector click previews from the latest bend and constrains waypoint edits", () => {
    const engine = createDiagramEngine()
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(interaction.beginEdgePathCreation("shift-wire", { id: 1, point: { x: 0, y: 0 } })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 30, y: 15 }, shiftKey: true })
    expect(interaction.getSnapshot().edgeCreationPreview?.target).toMatchObject({ kind: "point", point: { y: 0 } })
    interaction.pointerMove({ id: 1, point: { x: 50, y: 8 }, shiftKey: true })
    expect(interaction.getSnapshot().edgeCreationPreview?.target).toMatchObject({ kind: "point", point: { y: 0 } })
    const preview = interaction.getSnapshot().edgeCreationPreview!
    expect(interaction.finishEdgePathCreation()).toBe(true)
    expect(engine.getScene().entities.edgesById.get("shift-wire")?.points).toEqual(preview.points)
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    engine.dispatch({ type: "undo" })

    engine.dispatch({ type: "createEdge", edge: { id: "waypoint-wire", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 100 } }, points: [{ x: 50, y: 50 }] } })
    const point = { x: 50, y: 50 }
    expect(interaction.beginEdgeWaypointHandle("waypoint-wire", 0, { id: 2, point })).toBe(true)
    interaction.pointerMove({ id: 2, point: { x: 80, y: 60 }, shiftKey: true })
    const waypointPreview = interaction.getSnapshot().pathVertexPreview!.point
    expect(waypointPreview.y).toBe(50)
    expect(waypointPreview.x).toBeGreaterThan(80)
    expect(interaction.getPreviewGeometry("waypoint-wire")?.path).toContainEqual(waypointPreview)
    interaction.pointerUp({ id: 2, point: { x: 80, y: 60 }, shiftKey: true })
    expect(engine.getScene().entities.edgesById.get("waypoint-wire")?.points).toContainEqual(waypointPreview)
  })

  it("drags orthogonal connector segments in parallel, preserves attachments, and commits the exact preview once", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "a", kind: "node", x: 0, y: 0, width: 20, height: 20, portIds: ["pa"] },
        { id: "b", kind: "node", x: 200, y: 0, width: 20, height: 20, portIds: ["pb"] },
      ],
      ports: [
        { id: "pa", kind: "port", nodeId: "a", x: 20, y: 10 },
        { id: "pb", kind: "port", nodeId: "b", x: 0, y: 10 },
      ],
      edges: [{ id: "attached", kind: "edge", source: { kind: "port", portId: "pa" }, target: { kind: "port", portId: "pb" }, points: [{ x: 60, y: 10 }, { x: 60, y: 80 }, { x: 140, y: 80 }, { x: 140, y: 10 }] }],
    })
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    const initial = engine.serialize()
    const undoDepth = engine.getDiagnostics().undoDepth
    expect(interaction.beginEdgeSegmentHandle("attached", 1, { id: 1, point: { x: 60, y: 45 } })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 80, y: 45 } })
    const preview = interaction.getSnapshot().edgeSegmentPreview!
    expect(preview).toMatchObject({ id: "attached", segmentIndex: 1, axis: "vertical" })
    expect(preview.points).toEqual([{ x: 80, y: 10 }, { x: 80, y: 80 }, { x: 140, y: 80 }, { x: 140, y: 10 }])
    expect(interaction.getPreviewGeometry("attached")?.path).toEqual(preview.path)
    expect(engine.serialize()).toEqual(initial)
    expect(engine.getDiagnostics().undoDepth).toBe(undoDepth)
    interaction.pointerUp({ id: 1, point: { x: 80, y: 45 } })
    const committed = engine.getScene().entities.edgesById.get("attached")!
    expect(committed).toMatchObject({ source: { kind: "port", portId: "pa" }, target: { kind: "port", portId: "pb" }, points: preview.points })
    expect(engine.getGeometrySnapshot("attached")?.path).toEqual(preview.path)
    expect(engine.getDiagnostics().undoDepth).toBe(undoDepth + 1)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.get("attached")?.points).toEqual([{ x: 60, y: 10 }, { x: 60, y: 80 }, { x: 140, y: 80 }, { x: 140, y: 10 }])
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.edgesById.get("attached")?.points).toEqual(preview.points)
  })

  it("rejects terminal segment drags on an automatic route attached to ports at both ends", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "a", kind: "node", x: 0, y: 0, width: 20, height: 20, portIds: ["pa"] },
        { id: "b", kind: "node", x: 200, y: 100, width: 20, height: 20, portIds: ["pb"] },
      ],
      ports: [
        { id: "pa", kind: "port", nodeId: "a", x: 20, y: 10 },
        { id: "pb", kind: "port", nodeId: "b", x: 0, y: 10 },
      ],
      edges: [{ id: "auto-attached", kind: "edge", source: { kind: "port", portId: "pa" }, target: { kind: "port", portId: "pb" }, routing: { mode: "auto", strategy: "simple", firstAxis: "horizontal", targetDirection: "east" } }],
    })
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    const path = engine.getGeometrySnapshot("auto-attached")!.path!
    expect(interaction.beginEdgeSegmentHandle("auto-attached", 0, { id: 9, point: path[0]! })).toBe(false)
    expect(interaction.beginEdgeSegmentHandle("auto-attached", path.length - 2, { id: 10, point: path.at(-1)! })).toBe(false)
  })

  it("clamps a moved segment between the perpendicular coordinates of its endpoints", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "left", kind: "node", x: -20, y: -10, width: 20, height: 20, portIds: ["left-port"] },
        { id: "right", kind: "node", x: 100, y: 90, width: 20, height: 20, portIds: ["right-port"] },
      ],
      ports: [
        { id: "left-port", kind: "port", nodeId: "left", x: 20, y: 10 },
        { id: "right-port", kind: "port", nodeId: "right", x: 0, y: 10 },
      ],
      edges: [{ id: "bounded", kind: "edge", source: { kind: "port", portId: "left-port" }, target: { kind: "port", portId: "right-port" }, points: [{ x: 50, y: 0 }, { x: 50, y: 100 }] }],
    })
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(interaction.beginEdgeSegmentHandle("bounded", 1, { id: 1, point: { x: 50, y: 50 } })).toBe(true)

    interaction.pointerMove({ id: 1, point: { x: 300, y: 50 } })

    expect(interaction.getSnapshot().edgeSegmentPreview?.path).toEqual([{ x: 0, y: 0 }, { x: 86, y: 0 }, { x: 86, y: 100 }, { x: 100, y: 100 }])
    interaction.pointerUp({ id: 1, point: { x: 300, y: 50 } })
    expect(engine.getScene().entities.edgesById.get("bounded")).toMatchObject({ source: { kind: "port", portId: "left-port" }, target: { kind: "port", portId: "right-port" }, points: [{ x: 86, y: 0 }, { x: 86, y: 100 }] })
  })

  it("keeps free endpoints movable and rejects terminal segment drags at attached endpoints", () => {
    const free = createDiagramEngine({ edges: [{ id: "free", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 0 } } }] })
    const interaction = createDiagramInteractionController(free, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(interaction.beginEdgeSegmentHandle("free", 0, { id: 1, point: { x: 50, y: 0 } })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 50, y: 20 } })
    expect(interaction.getSnapshot().edgeSegmentPreview).toMatchObject({ path: [{ x: 0, y: 20 }, { x: 100, y: 20 }], points: [], source: { kind: "point", point: { x: 0, y: 20 } }, target: { kind: "point", point: { x: 100, y: 20 } } })
    interaction.pointerUp({ id: 1, point: { x: 50, y: 20 } })
    expect(free.getScene().entities.edgesById.get("free")).toMatchObject({ source: { point: { x: 0, y: 20 } }, target: { point: { x: 100, y: 20 } } })

    const attached = createDiagramEngine({ nodes: [{ id: "host", kind: "node", x: 0, y: 0, width: 20, height: 20, portIds: ["p"] }], ports: [{ id: "p", kind: "port", nodeId: "host", x: 20, y: 10 }], edges: [{ id: "edge", kind: "edge", source: { kind: "port", portId: "p" }, target: { kind: "point", point: { x: 100, y: 10 } }, points: [{ x: 60, y: 10 }] }] })
    const attachedInteraction = createDiagramInteractionController(attached, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(attachedInteraction.beginEdgeSegmentHandle("edge", 0, { id: 2, point: { x: 40, y: 10 } })).toBe(false)
    expect(attachedInteraction.getSnapshot().edgeSegmentPreview).toBeNull()
    expect(attached.getDiagnostics().undoDepth).toBe(0)
  })

  it("applies grid snapping to segment drags identically in preview and commit", () => {
    const engine = createDiagramEngine({ edges: [{ id: "line", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 0 } } }] })
    const interaction = createDiagramInteractionController(engine, { snap: { gridSize: 10, kinds: ["grid"] }, scheduleFrame: (callback) => callback() })
    expect(interaction.beginEdgeSegmentHandle("line", 0, { id: 1, point: { x: 50, y: 0 } })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 50, y: 17 } })
    const preview = interaction.getSnapshot().edgeSegmentPreview!
    expect(preview.path).toEqual([{ x: 0, y: 20 }, { x: 100, y: 20 }])
    expect(interaction.getSnapshot().snapResult).toMatchObject({ snapped: true, source: "grid" })
    interaction.pointerUp({ id: 1, point: { x: 50, y: 17 } })
    expect(engine.getGeometrySnapshot("line")?.path).toEqual(preview.path)
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("line")?.path).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }])
  })

  it("stores createPath as a canonical shape and validates world-space contour replacement", () => {
    const outer = { closed: true, segments: [{ kind: "cubic" as const, start: { x: 10, y: 10 }, control1: { x: 10, y: 0 }, control2: { x: 30, y: 0 }, end: { x: 30, y: 10 } }, { kind: "line" as const, start: { x: 30, y: 10 }, end: { x: 10, y: 10 } }] }
    const hole = { closed: true, hole: true, segments: [{ kind: "line" as const, start: { x: 15, y: 5 }, end: { x: 25, y: 5 } }, { kind: "line" as const, start: { x: 25, y: 5 }, end: { x: 15, y: 5 } }] }
    const engine = createDiagramEngine()
    expect(engine.dispatch({ type: "createPath", path: { id: "contract-path", kind: "path", contours: [outer, hole] } }).changed).toBe(true)
    expect(engine.getScene().entities.shapesById.has("contract-path")).toBe(true)
    expect(engine.getGeometrySnapshot("contract-path")?.kind).toBe("shape")
    expect(engine.queryEntities({ kinds: ["shape"] })).toContain("contract-path")
    expect(engine.hitTest({ x: 20, y: 2 }, { radius: 2 })?.kind).toBe("shape")
    const saved = engine.serialize()
    expect(saved.shapes.find((shape) => shape.id === "contract-path")?.pathContours?.[1]?.hole).toBe(true)
    const restored = createDiagramEngine(deserializeScene(saved))
    expect(restored.getScene().entities.shapesById.get("contract-path")?.id).toBe("contract-path")
    expect(restored.getGeometrySnapshot("contract-path")?.bounds).toEqual(engine.getGeometrySnapshot("contract-path")?.bounds)
    expect(engine.getGeometrySnapshot("contract-path")?.style?.fillRule).toBe("evenodd")

    const transformed = createDiagramEngine({ shapes: [{ id: "rotated", kind: "shape", shape: "line", x: 20, y: 30, width: 40, height: 20, rotation: 35, flipX: true, flipY: true, points: [{ x: 0, y: 0 }, { x: 40, y: 20 }] }] })
    const replacement = [{ closed: false, segments: [{ kind: "cubic" as const, start: { x: 50, y: 60 }, control1: { x: 65, y: 45 }, control2: { x: 85, y: 75 }, end: { x: 100, y: 60 } }] }]
    expect(transformed.dispatch({ type: "updateShapePath", id: "rotated", pathContours: replacement, worldSpace: true }).changed).toBe(true)
    const canonical = transformed.getScene().entities.shapesById.get("rotated")!
    expect(canonical.rotation).toBe(0)
    expect(canonical.flipX).toBe(false)
    expect(transformed.getGeometrySnapshot("rotated")?.pathContours?.[0]?.segments[0] && pathSegmentEndpoint(transformed.getGeometrySnapshot("rotated")!.pathContours![0]!.segments[0]!, "start")).toEqual(pathSegmentEndpoint(replacement[0]!.segments[0]!, "start"))
    const after = transformed.getGeometrySnapshot("rotated")?.bounds
    transformed.dispatch({ type: "undo" })
    transformed.dispatch({ type: "redo" })
    expect(transformed.getGeometrySnapshot("rotated")?.bounds).toEqual(after)

    const beforeRevision = engine.getDocumentRevision()
    const beforeEntities = engine.getScene().entities
    expect(engine.dispatch({ type: "createPath", path: { id: "empty-path", kind: "path", contours: [] } }).changed).toBe(false)
    expect(engine.dispatch({ type: "createPath", path: { id: "ambiguous-path", kind: "path", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], contours: [outer] } }).changed).toBe(false)
    expect(engine.getScene().entities).toBe(beforeEntities)
    expect(engine.getDocumentRevision()).toBe(beforeRevision)

    const legacy = createDiagramEngine({ shapes: [{ id: "legacy-both", kind: "shape", shape: "line", x: 0, y: 0, width: 10, height: 10, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }], pathContours: [{ segments: [{ kind: "line", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }] }] }] })
    expect(legacy.getGeometrySnapshot("legacy-both")?.pathContours?.[0]?.segments[0]).toMatchObject({ start: { x: 0, y: 0 }, end: { x: 10, y: 0 } })
  })

  it("resolves typed styles over legacy metadata and preserves cross-type render order", () => {
    const engine = createDiagramEngine({
      shapes: [
        { id: "shape-back", kind: "shape", shape: "rect", x: 0, y: 0, width: 20, height: 20, metadata: { zIndex: 0 } },
        { id: "shape-front", kind: "shape", shape: "rect", x: 40, y: 0, width: 20, height: 20, metadata: { zIndex: 20 }, visualStyle: { fill: "blue", fillRule: "nonzero", strokeWidth: 3 } },
      ],
      texts: [{ id: "between", kind: "text", x: 25, y: 0, text: "label", metadata: { zIndex: 10, fill: "red", stroke: "black", strokeDasharray: "4 2" } }],
    })
    expect(engine.getRenderOrder()).toEqual(["shape-back", "between", "shape-front"])
    expect(engine.getGeometrySnapshot("shape-front")?.style).toMatchObject({ fill: "blue", fillRule: "nonzero", strokeWidth: 3 })
    expect(engine.getGeometrySnapshot("between")?.style).toMatchObject({ fill: "red", stroke: "black", strokeDasharray: "4 2" })
    const saved = engine.serialize()
    const restored = createDiagramEngine(deserializeScene(saved))
    expect(restored.getRenderOrder()).toEqual(engine.getRenderOrder())
    expect(restored.getGeometrySnapshot("shape-front")?.style).toEqual(engine.getGeometrySnapshot("shape-front")?.style)
    engine.dispatch({ type: "updateEntityStyle", id: "shape-front", visualStyle: { fill: "green", strokeWidth: 4 } })
    expect(engine.getGeometrySnapshot("shape-front")?.style).toMatchObject({ fill: "green", strokeWidth: 4 })
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("shape-front")?.style).toMatchObject({ fill: "blue", strokeWidth: 3 })
    engine.dispatch({ type: "redo" })
    expect(engine.getGeometrySnapshot("shape-front")?.style).toMatchObject({ fill: "green", strokeWidth: 4 })
    engine.dispatch({ type: "undo" })
    engine.dispatch({ type: "setEntityMetadata", id: "between", metadata: { zIndex: 30, fill: "red", stroke: "black", strokeDasharray: "4 2" } })
    expect(engine.getRenderOrder()).toEqual(["shape-back", "shape-front", "between"])
    engine.dispatch({ type: "undo" })
    expect(engine.getRenderOrder()).toEqual(["shape-back", "between", "shape-front"])
  })

  it("creates major circular arcs through three points and preserves them through scene round trips", () => {
    const arc = createCircularArc({ x: 10, y: 0 }, { x: -10, y: 0 }, { x: 0, y: 10 })
    expect(arc.ok).toBe(true)
    if (!arc.ok) return
    expect(Math.abs(arc.value.segments[0]!.kind === "arc" ? arc.value.segments[0]!.sweepAngle : 0)).toBeGreaterThan(Math.PI)
    const engine = createDiagramEngine()
    expect(engine.dispatch({ type: "createPath", path: { id: "arc", kind: "path", contours: [arc.value] } }).changed).toBe(true)
    const geometry = engine.getGeometrySnapshot("arc")
    expect(geometry?.bounds.x).toBeCloseTo(-10)
    expect(geometry?.bounds.y).toBeCloseTo(-10)
    const beforeRotate = geometry?.pathContours?.[0]?.segments[0]
    expect(engine.dispatch({ type: "rotateEntities", entries: [{ id: "arc", rotation: 90 }] }).changed).toBe(true)
    expect(engine.getGeometrySnapshot("arc")?.pathContours?.[0]?.segments[0]).not.toEqual(beforeRotate)
    engine.dispatch({ type: "undo" })
    const saved = engine.serialize()
    const restored = createDiagramEngine(deserializeScene(saved))
    expect(restored.getGeometrySnapshot("arc")?.pathContours).toEqual(geometry?.pathContours)
    expect(createCircularArc({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 })).toMatchObject({ ok: false, code: "degenerate-arc" })
  })

  it("trims line fragments, ignores tangencies and returns outside circle arcs", () => {
    expect(trimLineByCrossing([{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 5, y: -5 }, { x: 5, y: 5 }], { x: 9, y: 0 })).toMatchObject({ ok: true, value: [{ x: 0, y: 0 }, { x: 5, y: 0 }] })
    expect(intersectLineSegments({ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 })).toBeNull()
    const arcs = trimCircleOutsideRect({ x: 0, y: 0 }, 10, { x: 5, y: -4, width: 10, height: 8 })
    expect(arcs.ok && arcs.value.length).toBe(1)
    expect(arcs.ok && arcs.value.every((contour) => contour.segments[0]?.kind === "arc" && contour.closed === false)).toBe(true)
    expect(trimCircleOutsideRect({ x: 0, y: 0 }, 10, { x: -20, y: -20, width: 40, height: 40 })).toMatchObject({ ok: true, value: [] })
    expect(trimCircleOutsideRect({ x: 5, y: 0 }, 10, { x: 0, y: -10, width: 20, height: 20 }).ok).toBe(true)
  })

  it("calculates selection sweep trims for multiple targets and commits the exact preview atomically", () => {
    const engine = createDiagramEngine({ shapes: [
      { id: "first", kind: "shape", shape: "line", x: 0, y: 20, width: 100, height: 0, metadata: { stroke: "red", custom: 7 } },
      { id: "second", kind: "shape", shape: "line", x: 0, y: 40, width: 100, height: 0 },
      { id: "untouched", kind: "shape", shape: "line", x: 0, y: 60, width: 100, height: 0 },
      { id: "boundary", kind: "shape", shape: "line", x: 70, y: 0, width: 0, height: 55 },
    ] })
    const originalUntouched = engine.getScene().entities.shapesById.get("untouched")
    const input = { targetIds: ["first", "second"], stroke: [{ x: 40, y: 50 }, { x: 40, y: 0 }], tolerance: 0.25 }
    const result = trimSelectionByStroke(engine.serialize(), input)
    expect(result.findings).toEqual([])
    expect(result.updates).toHaveLength(2)
    expect(result.targets[0]).toMatchObject({ changed: true, cutPoints: [{ x: 40, y: 20 }] })
    expect(result.targets[0]?.retained).toEqual([
      { segments: [{ kind: "line", start: { x: 0, y: 20 }, end: { x: 40, y: 20 } }], closed: false },
      { segments: [{ kind: "line", start: { x: 70, y: 20 }, end: { x: 100, y: 20 } }], closed: false },
    ])

    const batch = engine.dispatchBatch(result.updates)
    expect(batch).toMatchObject({ ok: true, changed: true, affectedIds: ["first", "second"] })
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    expect(engine.getScene().entities.shapesById.get("first")).toMatchObject({ metadata: { stroke: "red", custom: 7 } })
    expect(engine.getScene().entities.shapesById.get("untouched")).toBe(originalUntouched)
    expect(engine.getGeometrySnapshot("first")?.pathContours).toEqual(createDiagramEngine({ shapes: [result.targets[0]!.preview!] }).getGeometrySnapshot("first")?.pathContours)
    engine.dispatch({ type: "undo" })
    expect(engine.serialize().shapes).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "first", x: 0, y: 20, width: 100, metadata: { stroke: "red", custom: 7 } }),
      expect.objectContaining({ id: "second", x: 0, y: 40, width: 100 }),
    ]))
    engine.dispatch({ type: "redo" })
    expect(engine.getGeometrySnapshot("first")?.pathContours).toEqual(createDiagramEngine({ shapes: [result.targets[0]!.preview!] }).getGeometrySnapshot("first")?.pathContours)
  })

  it("requires a separate trim boundary for a selected rectangle and leaves it unchanged when missing", () => {
    const engine = createDiagramEngine({ shapes: [
      { id: "selected-rect", kind: "shape", shape: "rect", x: 0, y: 0, width: 100, height: 80, visualStyle: { fill: "#abc", stroke: "#123" }, metadata: { equipment: "Q1" } },
      { id: "unselected-rect", kind: "shape", shape: "rect", x: 120, y: 0, width: 100, height: 80 },
    ] })
    const before = engine.serialize()
    const result = trimSelectionByStroke(before, { targetIds: ["selected-rect"], stroke: [{ x: 50, y: -10 }, { x: 50, y: 90 }], tolerance: 0.01 })
    expect(result.targets[0]).toMatchObject({ changed: false, finding: { code: "unsupported-target" } })
    expect(result.updates).toEqual([])
    expect(engine.getScene().entities.shapesById.get("unselected-rect")).toEqual(before.shapes?.find((shape) => shape.id === "unselected-rect"))
    expect(engine.serialize()).toEqual(before)
  })

  it("intersects and splits cubic segments exactly with matching preview and commit geometry", () => {
    const engine = createDiagramEngine({ shapes: [
      { id: "curve", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 75, pathContours: [{ closed: false, segments: [{ kind: "cubic", start: { x: 0, y: 0 }, control1: { x: 0, y: 100 }, control2: { x: 100, y: 100 }, end: { x: 100, y: 0 } }] }] },
      { id: "boundary", kind: "shape", shape: "line", x: 25, y: -10, width: 0, height: 100 },
    ] })
    const result = trimSelectionByStroke(engine.serialize(), { targetIds: ["curve"], stroke: [{ x: 50, y: -10 }, { x: 50, y: 110 }], tolerance: 0.01 })
    expect(result.findings).toEqual([])
    expect(result.targets[0]?.cutPoints[0]).toMatchObject({ x: 50, y: 75 })
    const kept = result.targets[0]?.retained[0]?.segments[0]
    expect(kept?.kind).toBe("cubic")
    expect(result.targets[0]?.boundaryIntersections[0]?.point.x).toBeCloseTo(25)
    expect(engine.dispatchBatch(result.updates).ok).toBe(true)
    expect(engine.getGeometrySnapshot("curve")?.pathContours).toEqual(createDiagramEngine({ shapes: [result.targets[0]!.preview!] }).getGeometrySnapshot("curve")?.pathContours)
  })

  it("returns no-boundary or unsupported-target findings for circular and native rectangle targets", () => {
    const circle = createDiagramEngine({ shapes: [{ id: "circle", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 100, pathContours: [{ closed: true, segments: [{ kind: "arc", center: { x: 50, y: 50 }, radius: 40, startAngle: 0, sweepAngle: Math.PI * 2 }] }] }] })
    const circleResult = trimSelectionByStroke(circle.serialize(), { targetIds: ["circle"], stroke: [{ x: 50, y: 0 }, { x: 50, y: 100 }], tolerance: 0.01 })
    expect(circleResult.targets[0]).toMatchObject({ changed: false, finding: { code: "no-boundary" }, sweepCrossings: [{ x: 50, y: 10 }, { x: 50, y: 90 }] })

    const rotation = 37
    const center = { x: 60, y: 60 }
    const transform = (point: DiagramPoint) => rotatePoint(point, center, rotation)
    const transformed = createDiagramEngine({ shapes: [{ id: "rotated-rect", kind: "shape", shape: "rect", x: 10, y: 20, width: 100, height: 80, rotation, flipX: true }] })
    const transformedResult = trimSelectionByStroke(transformed.serialize(), { targetIds: ["rotated-rect"], stroke: [transform({ x: 60, y: 0 }), transform({ x: 60, y: 120 })], tolerance: 0.01 })
    expect(transformedResult.targets[0]).toMatchObject({ changed: false, finding: { code: "unsupported-target" } })
  })

  it("returns typed findings without changing ambiguous holes and self-crossing strokes", () => {
    const donut = createDiagramEngine({ shapes: [{ id: "donut", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 100, pathContours: [
      { closed: true, segments: [{ kind: "line", start: { x: 0, y: 0 }, end: { x: 100, y: 0 } }, { kind: "line", start: { x: 100, y: 0 }, end: { x: 100, y: 100 } }, { kind: "line", start: { x: 100, y: 100 }, end: { x: 0, y: 100 } }, { kind: "line", start: { x: 0, y: 100 }, end: { x: 0, y: 0 } }] },
      { closed: true, hole: true, segments: [{ kind: "line", start: { x: 40, y: 40 }, end: { x: 60, y: 40 } }, { kind: "line", start: { x: 60, y: 40 }, end: { x: 60, y: 60 } }, { kind: "line", start: { x: 60, y: 60 }, end: { x: 40, y: 60 } }, { kind: "line", start: { x: 40, y: 60 }, end: { x: 40, y: 40 } }] },
    ] }] })
    const before = donut.serialize()
    const result = trimSelectionByStroke(before, { targetIds: ["donut"], stroke: [{ x: 50, y: -10 }, { x: 50, y: 110 }], tolerance: 0.01 })
    expect(result.targets[0]).toMatchObject({ changed: false, finding: { code: "no-boundary" } })
    expect(result.updates).toEqual([])
    expect(donut.serialize()).toEqual(before)
    const crossingStroke = trimSelectionByStroke(before, { targetIds: ["donut"], stroke: [{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }, { x: 100, y: 0 }], tolerance: 0.01 })
    expect(crossingStroke.findings[0]?.code).toBe("self-intersecting-stroke")
    expect(crossingStroke.updates).toEqual([])
  })

  it("selects the first crossing in gesture direction and handles transformed lines and exact arcs", () => {
    const multi = createDiagramEngine({ shapes: [
      { id: "multi", kind: "shape", shape: "line", x: 0, y: 50, width: 100, height: 0 },
      { id: "left-boundary", kind: "shape", shape: "line", x: 10, y: 40, width: 0, height: 20 },
      { id: "right-boundary", kind: "shape", shape: "line", x: 90, y: 40, width: 0, height: 20 },
    ] })
    const first = trimSelectionByStroke(multi.serialize(), { targetIds: ["multi"], stroke: [{ x: 20, y: 40 }, { x: 20, y: 60 }, { x: 80, y: 60 }, { x: 80, y: 40 }], tolerance: 0.01 })
    expect(first.targets[0]?.sweepCrossings).toEqual([{ x: 20, y: 50 }, { x: 80, y: 50 }])
    expect(first.targets[0]?.boundaryIntersections).toEqual([{ point: { x: 10, y: 50 }, boundaryId: "left-boundary" }, { point: { x: 90, y: 50 }, boundaryId: "right-boundary" }])
    expect(first.targets[0]?.retained).toEqual([
      { segments: [{ kind: "line", start: { x: 0, y: 50 }, end: { x: 10, y: 50 } }], closed: false },
      { segments: [{ kind: "line", start: { x: 20, y: 50 }, end: { x: 80, y: 50 } }], closed: false },
      { segments: [{ kind: "line", start: { x: 90, y: 50 }, end: { x: 100, y: 50 } }], closed: false },
    ])

    const transformed = createDiagramEngine({ shapes: [
      { id: "rotated", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 40, rotation: 90, flipX: true, points: [{ x: 0, y: 20 }, { x: 100, y: 20 }] },
      { id: "rotated-boundary", kind: "shape", shape: "line", x: 0, y: 50, width: 100, height: 0 },
    ] })
    const transformedResult = trimSelectionByStroke(transformed.serialize(), { targetIds: ["rotated"], stroke: [{ x: 0, y: 20 }, { x: 100, y: 20 }], tolerance: 0.01 })
    expect(transformedResult.targets[0]?.sweepCrossings[0]?.x).toBeCloseTo(50)
    expect(transformedResult.targets[0]?.sweepCrossings[0]?.y).toBeCloseTo(20)
    expect(transformedResult.targets[0]?.boundaryIntersections[0]?.point).toEqual({ x: 50, y: 50 })
    expect(transformed.dispatchBatch(transformedResult.updates).ok).toBe(true)

    const arc = createDiagramEngine({ shapes: [{ id: "arc", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 100, pathContours: [{ segments: [{ kind: "arc", center: { x: 50, y: 50 }, radius: 40, startAngle: 0, sweepAngle: Math.PI }], closed: false }] }] })
    const arcResult = trimSelectionByStroke(arc.serialize(), { targetIds: ["arc"], stroke: [{ x: 50, y: 0 }, { x: 50, y: 100 }], tolerance: 0.01 })
    expect(arcResult.targets[0]?.sweepCrossings[0]?.y).toBeCloseTo(90)
    expect(arcResult.targets[0]?.finding?.code).toBe("no-boundary")

    const polyline = createDiagramEngine({ shapes: [{ id: "poly", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 40, points: [{ x: 0, y: 10 }, { x: 100, y: 10 }, { x: 100, y: 30 }, { x: 0, y: 30 }] }] })
    const polylineResult = trimSelectionByStroke(polyline.serialize(), { targetIds: ["poly"], stroke: [{ x: 40, y: 0 }, { x: 40, y: 40 }], tolerance: 0.01 })
    expect(polylineResult.targets[0]?.cutPoints).toEqual([{ x: 40, y: 10 }, { x: 40, y: 30 }])
    expect(polylineResult.targets[0]?.finding?.code).toBe("no-boundary")
  })

  it("trims to the nearest boundaries on both sides of each sweep crossing", () => {
    const engine = createDiagramEngine({ shapes: [
      { id: "target", kind: "shape", shape: "line", x: 0, y: 0, width: 100, height: 0, visualStyle: { stroke: "red" }, metadata: { custom: 1 } },
      { id: "left", kind: "shape", shape: "line", x: 20, y: -10, width: 0, height: 20 },
      { id: "right", kind: "shape", shape: "line", x: 80, y: -10, width: 0, height: 20 },
    ] })
    const stroke = [{ x: 50, y: -10 }, { x: 50, y: 10 }]
    const result = trimSelectionByStroke(engine.serialize(), { targetIds: ["target"], stroke, tolerance: 0.01, side: "both" })
    expect(result.findings).toEqual([])
    expect(result.targets[0]).toMatchObject({ changed: true, sweepCrossings: [{ x: 50, y: 0 }], boundaryIntersections: [{ point: { x: 80, y: 0 }, boundaryId: "right" }, { point: { x: 20, y: 0 }, boundaryId: "left" }] })
    expect(result.targets[0]?.retained).toEqual([
      { segments: [{ kind: "line", start: { x: 0, y: 0 }, end: { x: 20, y: 0 } }], closed: false },
      { segments: [{ kind: "line", start: { x: 80, y: 0 }, end: { x: 100, y: 0 } }], closed: false },
    ])
    expect(result.targets[0]?.preview).toMatchObject({ id: "target", visualStyle: { stroke: "red" }, metadata: { custom: 1 } })
    const reversed = trimSelectionByStroke(engine.serialize(), { targetIds: ["target"], stroke: [...stroke].reverse(), tolerance: 0.01, side: "both" })
    expect(reversed.targets[0]?.retained).toEqual(result.targets[0]?.retained)
    expect(engine.dispatchBatch(result.updates).ok).toBe(true)
    expect(engine.getGeometrySnapshot("target")?.pathContours).toEqual(createDiagramEngine({ shapes: [result.targets[0]!.preview!] }).getGeometrySnapshot("target")?.pathContours)
  })

  it("returns findings and leaves unsupported, connected, anchored, invalid, or untouched targets unchanged", () => {
    const engine = createDiagramEngine({
      shapes: [
        { id: "line", kind: "shape", shape: "line", x: 0, y: 20, width: 100, height: 0 },
        { id: "box", kind: "shape", shape: "rect", x: 0, y: 0, width: 20, height: 20 },
        { id: "locked", kind: "shape", shape: "line", x: 0, y: 40, width: 100, height: 0, metadata: { locked: true } },
        { id: "anchored", kind: "shape", shape: "line", x: 0, y: 60, width: 100, height: 0 },
      ],
      ports: [{ id: "p", kind: "port", hostId: "anchored", anchor: { kind: "vertex", index: 0 } }],
      edges: [{ id: "wire", kind: "edge", source: { kind: "port", portId: "p" }, target: { kind: "point", point: { x: 100, y: 60 } } }],
    })
    const before = engine.serialize()
    const stroke = [{ x: 50, y: 0 }, { x: 50, y: 80 }]
    const result = trimSelectionByStroke(before, { targetIds: ["line", "box", "locked", "anchored", "wire", "missing"], stroke, tolerance: 0.01 })
    expect(result.findings.map(({ targetId, code }) => [targetId, code])).toEqual([
      ["line", "no-boundary"], ["box", "unsupported-target"], ["locked", "locked-target"], ["anchored", "anchored-host"], ["wire", "connected-edge"], ["missing", "unsupported-target"],
    ])
    expect(result.updates).toEqual([])
    expect(trimSelectionByStroke(before, { targetIds: ["line"], stroke: [{ x: 10, y: 21 }, { x: 90, y: 21 }], tolerance: 0 }).targets[0]?.finding?.code).toBe("no-intersection")
    expect(trimSelectionByStroke(before, { targetIds: ["line"], stroke: [{ x: 20, y: 20 }, { x: 80, y: 20 }], tolerance: 0 }).targets[0]?.finding?.code).toBe("ambiguous-intersection")
    expect(trimSelectionByStroke(before, { targetIds: ["line"], stroke: [{ x: 0, y: 0 }], tolerance: 0 }).findings[0]?.code).toBe("invalid-input")
    expect(engine.serialize()).toEqual(before)

    const arcScene = { shapes: [{ id: "arc", kind: "shape" as const, shape: "line", x: 0, y: 0, width: 100, height: 100, pathContours: [{ segments: [{ kind: "arc" as const, center: { x: 50, y: 50 }, radius: 40, startAngle: 0, sweepAngle: Math.PI }], closed: false }] }] }
    expect(trimSelectionByStroke(arcScene, { targetIds: ["arc"], stroke: [{ x: 0, y: 90 }, { x: 100, y: 90 }], tolerance: 0.01 }).targets[0]?.finding?.code).toBe("ambiguous-intersection")
  })

  it("joins selected shoulders and subtracts rectangle contours from circles with holes", () => {
    const joined = trimAndJoinLines([{ x: 0, y: 5 }, { x: 10, y: 5 }], [{ x: 5, y: 0 }, { x: 5, y: 10 }], { x: 0, y: 5 }, { x: 5, y: 10 })
    expect(joined).toMatchObject({ ok: true, value: { closed: false, segments: [{ kind: "line", start: { x: 0, y: 5 } }, { kind: "line", end: { x: 5, y: 10 } }] } })
    const subtraction = subtractRectFromCircle({ x: 0, y: 0 }, 20, { x: -4, y: -4, width: 8, height: 8 })
    expect(subtraction.ok && subtraction.value).toHaveLength(2)
    expect(subtraction.ok && subtraction.value[1]?.hole).toBe(true)
    if (subtraction.ok) {
      const engine = createDiagramEngine()
      expect(engine.dispatch({ type: "createPath", path: { id: "donut", kind: "path", contours: subtraction.value } }).changed).toBe(true)
      expect(engine.hitTest({ x: 0, y: 0 })).toBeNull()
      expect(engine.hitTest({ x: 15, y: 0 })?.id).toBe("donut")
      expect(createDiagramEngine(deserializeScene(engine.serialize())).getGeometrySnapshot("donut")?.pathContours).toEqual(subtraction.value)
    }
    const partial = subtractRectFromCircle({ x: 0, y: 0 }, 20, { x: 10, y: -5, width: 15, height: 10 })
    expect(partial.ok).toBe(true)
    expect(partial.ok && partial.value.length).toBeGreaterThan(0)
    expect(partial.ok && partial.value.every((contour) => contour.closed === true)).toBe(true)
    expect(subtractRectFromCircle({ x: 0, y: 0 }, 20, { x: 30, y: 30, width: 5, height: 5 })).toMatchObject({ ok: true, value: [{ closed: true }] })
    expect(subtractRectFromCircle({ x: 0, y: 0 }, 20, { x: -30, y: -30, width: 60, height: 60 })).toMatchObject({ ok: true, value: [] })
    expect(trimAndJoinLines([{ x: 0, y: 0 }, { x: 1, y: 0 }], [{ x: 0, y: 2 }, { x: 1, y: 2 }], { x: 0, y: 0 }, { x: 0, y: 2 })).toMatchObject({ ok: false, code: "no-intersection" })
  })

  it("parses, validates, bounds, transforms, and round-trips exact cubic path geometry", () => {
    const parsed = parseSvgPathData("M 0 0 C 0 100 100 100 100 0 Z M 30 20 L 70 20 L 50 50 Z")
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.value).toHaveLength(2)
    expect(parsed.value[0]?.segments[0]).toEqual({ kind: "cubic", start: { x: 0, y: 0 }, control1: { x: 0, y: 100 }, control2: { x: 100, y: 100 }, end: { x: 100, y: 0 } })

    const engine = createDiagramEngine()
    expect(engine.dispatchBatch([{ type: "createPath", path: { id: "cubic", kind: "path", contours: parsed.value } }]).ok).toBe(true)
    const geometry = engine.getGeometrySnapshot("cubic")!
    expect(geometry.bounds.y).toBe(0)
    expect(geometry.bounds.height).toBeCloseTo(75)
    expect(engine.hitTest({ x: 50, y: 75 }, { radius: 1 })?.id).toBe("cubic")
    expect(engine.hitTest({ x: 50, y: 90 }, { radius: 1 })).toBeNull()
    const saved = engine.serialize()
    const restored = createDiagramEngine(deserializeScene(saved))
    expect(restored.getGeometrySnapshot("cubic")?.pathContours).toEqual(parsed.value)
    engine.dispatch({ type: "setSelection", selection: { ids: ["cubic"], primaryId: "cubic" } })
    engine.importClipboard(engine.exportSelection(), { x: 40, y: 20 })
    const copyId = [...engine.getScene().entities.shapesById.keys()].find((id) => id !== "cubic")!
    expect(engine.getScene().entities.shapesById.get(copyId)?.pathContours).toEqual(parsed.value)
    engine.dispatch({ type: "groupEntities", id: "curve-group", ids: ["cubic", copyId] })
    expect(engine.getScene().entities.groupsById.get("curve-group")?.childIds).toEqual(["cubic", copyId])
    engine.dispatch({ type: "ungroupEntities", ids: ["curve-group"] })
    expect(engine.getScene().entities.shapesById.get("cubic")?.pathContours?.[0]?.segments[0]?.kind).toBe("cubic")

    const revision = engine.getDocumentRevision()
    const rejected = engine.dispatchBatch([{ type: "updateShapePath", id: "cubic", pathContours: parsed.value }], { expectedRevision: revision - 1 })
    expect(rejected).toMatchObject({ ok: false, reason: "revision-mismatch" })
    expect(engine.getDocumentRevision()).toBe(revision)
    expect(engine.dispatch({ type: "resizeEntities", entries: [{ id: "cubic", width: 200, height: 150 }] }).changed).toBe(true)
    expect(engine.getGeometrySnapshot("cubic")?.pathContours?.[0]?.segments[0]).toMatchObject({ control1: { x: 0, y: 200 }, control2: { x: 200, y: 200 } })
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("cubic")?.pathContours).toEqual(parsed.value)
    expect(engine.dispatch({ type: "rotateEntities", entries: [{ id: "cubic", rotation: 90 }] }).changed).toBe(true)
    expect(engine.getGeometrySnapshot("cubic")?.pathContours?.[0]?.segments[0]?.kind).toBe("cubic")
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("cubic")?.pathContours).toEqual(parsed.value)
  })

  it("rejects malformed or discontinuous cubic contours and trims valid cubic segments", () => {
    expect(parseSvgPathData("M 0 0 Q 1 2 3 4")).toMatchObject({ ok: false, code: "unsupported-geometry" })
    expect(() => createDiagramEngine({ shapes: [{ id: "bad", kind: "shape", shape: "line", x: 0, y: 0, width: 3, height: 3, pathContours: [{ closed: false, segments: [
      { kind: "cubic", start: { x: 0, y: 0 }, control1: { x: 0, y: Number.NaN }, control2: { x: 2, y: 2 }, end: { x: 3, y: 3 } },
    ] }] }] })).toThrow(TypeError)
    expect(() => createDiagramEngine({ shapes: [{ id: "gap", kind: "shape", shape: "line", x: 0, y: 0, width: 3, height: 1, pathContours: [{ closed: false, segments: [
      { kind: "line", start: { x: 0, y: 0 }, end: { x: 1, y: 0 } },
      { kind: "cubic", start: { x: 2, y: 0 }, control1: { x: 2, y: 1 }, control2: { x: 3, y: 1 }, end: { x: 3, y: 0 } },
    ] }] }] })).toThrow(TypeError)
    const engine = createDiagramEngine({ shapes: [
      { id: "curve", kind: "shape", shape: "line", x: 0, y: 0, width: 30, height: 0, pathContours: [{ closed: false, segments: [{ kind: "cubic", start: { x: 0, y: 0 }, control1: { x: 10, y: 20 }, control2: { x: 20, y: 20 }, end: { x: 30, y: 0 } }] }] },
      { id: "boundary", kind: "shape", shape: "line", x: 25, y: -5, width: 0, height: 30 },
    ] })
    const trim = trimSelectionByStroke(engine.serialize(), { targetIds: ["curve"], stroke: [{ x: 10, y: 25 }, { x: 10, y: -5 }], tolerance: 0.1 })
    expect(trim.targets[0]?.changed).toBe(true)
    expect(trim.targets[0]?.retained).toHaveLength(2)
    expect(trim.targets[0]?.retained.every((contour) => contour.segments.length === 1 && contour.segments[0]?.kind === "cubic")).toBe(true)
  })

  it("locks user edits and active gestures while allowing authoritative scene replacement", () => {
    const engine = createDiagramEngine({ shapes: [{ id: "editable", kind: "shape", shape: "rect", x: 0, y: 0, width: 20, height: 20 }] })
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false } })
    expect(interaction.beginPathCreation("pending", { id: 1, point: { x: 0, y: 0 } })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 30, y: 30 } })
    expect(interaction.getSnapshot().pathCreationPreview).not.toBeNull()
    engine.dispatch({ type: "updateEntities", updates: [{ id: "editable", metadata: { revision: 1 } }] })
    engine.dispatch({ type: "undo" })
    const original = engine.serialize()
    const revision = engine.getDocumentRevision()
    const undoDepth = engine.getDiagnostics().undoDepth
    engine.setEditingLocked(true)
    expect(interaction.getSnapshot()).toMatchObject({ editingLocked: true, pathCreationPreview: null })
    expect(interaction.getSnapshot().active).toBe(false)
    interaction.pointerUp({ id: 1, point: { x: 30, y: 30 } })
    expect(interaction.beginLineCreation("blocked", { id: 2, point: { x: 0, y: 0 } })).toBe(false)
    expect(engine.dispatch({ type: "createTable", table: { id: "blocked-table", kind: "table", x: 0, y: 0, width: 50, height: 30, rowCount: 1, columnCount: 1 } })).toMatchObject({ changed: false, reason: "scene-locked" })
    expect(engine.dispatch({ type: "undo" })).toMatchObject({ changed: false, reason: "scene-locked" })
    expect(engine.dispatch({ type: "redo" })).toMatchObject({ changed: false, reason: "scene-locked" })
    expect(engine.dispatch({ type: "updateEntities", updates: [{ id: "editable", metadata: { blocked: true } }] })).toMatchObject({ changed: false, reason: "scene-locked" })
    expect(engine.dispatch({ type: "deleteEntities", ids: ["editable"] })).toMatchObject({ changed: false, reason: "scene-locked" })
    expect(engine.dispatchBatch([{ type: "createPath", path: { id: "blocked-path", kind: "path", contours: [] } }])).toMatchObject({ ok: false, reason: "scene-locked" })
    expect(engine.serialize()).toEqual(original)
    expect(engine.getDocumentRevision()).toBe(revision)
    expect(engine.getDiagnostics().undoDepth).toBe(undoDepth)

    engine.transact(() => ({ ...original, shapes: [{ id: "server", kind: "shape", shape: "rect", x: 1, y: 2, width: 10, height: 10 }] }))
    expect(engine.isEditingLocked()).toBe(true)
    expect(engine.getScene().entities.shapesById.has("server")).toBe(true)
    engine.setEditingLocked(false)
    expect(interaction.getSnapshot().editingLocked).toBe(false)
    expect(engine.dispatch({ type: "createPath", path: { id: "after-unlock", kind: "path", contours: [{ closed: false, segments: [{ kind: "line", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }] }] } }).changed).toBe(true)
    interaction.dispose()
  })

  it("keeps accepted port endpoints exact with ortho and strict grid while routing the lead", () => {
    const makeEngine = (offGrid: boolean) => createDiagramEngine({
      nodes: [
        { id: "a", kind: "node", x: 0, y: 0, width: offGrid ? 43 : 40, height: 40, portIds: ["ap"] },
        { id: "b", kind: "node", x: offGrid ? 103 : 100, y: offGrid ? 63 : 60, width: 40, height: 40, portIds: ["bp"] },
      ],
      ports: [
        { id: "ap", kind: "port", nodeId: "a", x: offGrid ? 43 : 40, y: offGrid ? 17 : 20 },
        { id: "bp", kind: "port", nodeId: "b", x: 0, y: offGrid ? 20 : 20 },
      ],
      viewport: { x: 0, y: 0, width: 300, height: 200, zoom: 1 },
    })
    for (const strictGrid of [false, true]) {
      const offGrid = strictGrid
      const engine = makeEngine(offGrid)
      const sourcePoint = offGrid ? { x: 43, y: 17 } : { x: 40, y: 20 }
      const targetPoint = offGrid ? { x: 103, y: 83 } : { x: 100, y: 80 }
      const pointer = createDiagramInteractionController(engine, {
        scheduleFrame: (callback) => callback(),
        snap: { tolerancePx: 12, gridSize: 10, strictGrid, snapToPorts: true, snapToAlignment: false, snapToEqualSpacing: false, ortho: true },
      })
      expect(pointer.beginEdgePathCreation("wire", { id: 1, point: sourcePoint }, { mode: "auto", terminalLead: 12, clearance: 0 })).toBe(true)
      pointer.pointerMove({ id: 1, point: targetPoint, shiftKey: true })
      const preview = pointer.getSnapshot().edgeCreationPreview!
      expect(preview.target).toEqual({ kind: "port", portId: "bp" })
      expect(preview.path[0]).toEqual(sourcePoint)
      expect(preview.path.at(-1)).toEqual(targetPoint)
      expect(preview.path.slice(1).every((point, index) => point.x === preview.path[index]!.x || point.y === preview.path[index]!.y)).toBe(true)
      pointer.pointerDown({ id: 1, point: targetPoint, shiftKey: true })
      pointer.pointerUp({ id: 1, point: targetPoint, shiftKey: true })
      expect(engine.getScene().entities.edgesById.get("wire")).toMatchObject({ source: preview.source, target: preview.target, points: preview.points })
      expect(engine.getGeometrySnapshot("wire")?.path).toEqual(preview.path)
      engine.dispatch({ type: "undo" })
      expect(engine.getScene().entities.edgesById.has("wire")).toBe(false)
      engine.dispatch({ type: "redo" })
      expect(engine.getScene().entities.edgesById.get("wire")?.target).toEqual({ kind: "port", portId: "bp" })
      pointer.dispose()
    }
  })

  it("commits connector branches and hosted route ports as stable undoable attachments", () => {
    const engine = createDiagramEngine({ edges: [
      { id: "trunk", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 0 } } },
    ] })
    const pointer = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { tolerancePx: 8 } })
    const beforeDepth = engine.getDiagnostics().undoDepth
    expect(pointer.beginEdgePathCreation("branch", { id: 2, point: { x: 50, y: 0 }, shiftKey: true }, { mode: "manual" })).toBe(true)
    pointer.pointerMove({ id: 2, point: { x: 90, y: 50 } })
    const preview = pointer.getSnapshot().edgeCreationPreview!
    expect(preview.source.kind).toBe("junction")
    expect(preview.prospectiveJunctions).toMatchObject([{ hostEdgeId: "trunk", point: { x: 50, y: 0 } }])
    expect(engine.dispatch({ type: "createShape", shape: { id: "unrelated", kind: "shape", shape: "rect", x: 200, y: 200, width: 10, height: 10 } }).changed).toBe(true)
    pointer.finishEdgePathCreation({ x: 90, y: 50 })
    const edge = engine.getScene().entities.edgesById.get("branch")!
    expect(edge.source).toEqual(preview.source)
    expect(engine.getDiagnostics().undoDepth).toBe(beforeDepth + 2)
    const junctionId = edge.source.kind === "junction" ? edge.source.junctionId : ""
    expect(engine.serialize().junctions).toContainEqual(expect.objectContaining({ id: junctionId, hostEdgeId: "trunk", anchor: { kind: "route", fraction: 0.5 } }))
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.has("branch")).toBe(false)
    expect(engine.getScene().entities.junctionsById.has(junctionId)).toBe(false)
    engine.dispatch({ type: "redo" })
    expect(engine.getScene().entities.edgesById.get("branch")?.source).toEqual({ kind: "junction", junctionId })

    expect(pointer.beginPortCreation("trunk-port", { id: 3, point: { x: 50, y: 0 } }, { hostId: "trunk" })).toBe(true)
    const portPreview = pointer.getSnapshot().portCreationPreview!
    expect(portPreview).toMatchObject({ hostId: "trunk", anchor: { kind: "route", fraction: 0.5 }, point: { x: 50, y: 0 } })
    pointer.pointerDown({ id: 3, point: { x: 50, y: 0 } })
    pointer.pointerUp({ id: 3, point: { x: 50, y: 0 } })
    expect(engine.getGeometrySnapshot("trunk-port")?.point).toEqual(portPreview.point)
    const serialized = engine.serialize()
    expect(createDiagramEngine(deserializeScene(serialized)).serialize()).toEqual(serialized)

    engine.dispatch({ type: "moveEntities", ids: ["trunk"], delta: { x: 20, y: 10 } })
    expect(engine.getGeometrySnapshot(junctionId)?.point).toEqual({ x: 70, y: 10 })
    expect(engine.getGeometrySnapshot("trunk-port")?.point).toEqual({ x: 70, y: 10 })
    expect(engine.getGeometrySnapshot("branch")?.path?.[0]).toEqual({ x: 70, y: 10 })
    engine.dispatch({ type: "setSelection", selection: { ids: ["trunk", "branch"], primaryId: "branch" } })
    const pasted = engine.importClipboard(engine.exportSelection(), { x: 200, y: 0 })
    expect(pasted.changed).toBe(true)
    const pastedBranchId = engine.getScene().selection.ids.find((id) => engine.getScene().entities.edgesById.get(id)?.source.kind === "junction")!
    const pastedBranch = engine.getScene().entities.edgesById.get(pastedBranchId)!
    const pastedJunctionId = pastedBranch.source.kind === "junction" ? pastedBranch.source.junctionId : ""
    const pastedJunction = engine.getScene().entities.junctionsById.get(pastedJunctionId)!
    expect(pastedJunction).toMatchObject({ hostEdgeId: expect.not.stringMatching(/^trunk$/) })
    expect(engine.getScene().entities.edgesById.has(pastedJunction.hostEdgeId)).toBe(true)
    expect(pastedBranchId).not.toBe("branch")
    engine.dispatch({ type: "deleteEntities", ids: ["trunk"] })
    expect(engine.getScene().entities.edgesById.has("trunk")).toBe(false)
    expect(engine.getScene().entities.edgesById.has("branch")).toBe(false)
    expect(engine.getScene().entities.junctionsById.has(junctionId)).toBe(false)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.has("trunk")).toBe(true)
    expect(engine.getScene().entities.edgesById.has("branch")).toBe(true)
    pointer.dispose()
  })

  it("rejects direct and indirect route anchor dependency cycles", () => {
    const direct = {
      edges: [{ id: "a", kind: "edge" as const, source: { kind: "point" as const, point: { x: 0, y: 0 } }, target: { kind: "junction" as const, junctionId: "ja" } }],
      junctions: [{ id: "ja", kind: "junction" as const, hostEdgeId: "a", anchor: { kind: "route" as const, fraction: 0.5 } }],
    }
    expect(() => createDiagramEngine(direct)).toThrow(/route cycle/)
    const indirect = {
      edges: [
        { id: "a", kind: "edge" as const, source: { kind: "point" as const, point: { x: 0, y: 0 } }, target: { kind: "junction" as const, junctionId: "jb" } },
        { id: "b", kind: "edge" as const, source: { kind: "point" as const, point: { x: 20, y: 0 } }, target: { kind: "junction" as const, junctionId: "ja" } },
      ],
      junctions: [
        { id: "ja", kind: "junction" as const, hostEdgeId: "a", anchor: { kind: "route" as const, fraction: 0.5 } },
        { id: "jb", kind: "junction" as const, hostEdgeId: "b", anchor: { kind: "route" as const, fraction: 0.5 } },
      ],
    }
    expect(() => createDiagramEngine(indirect)).toThrow(/route cycle/)
  })

  it("keeps fixed junctions on automatic host routes and rejects impossible reroutes atomically", () => {
    const engine = createDiagramEngine({ edges: [
      { id: "auto-host", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 200, y: 0 } }, routing: { mode: "auto", terminalLead: 0, clearance: 0 } },
    ] })
    expect(engine.dispatch({ type: "createJunction", junction: { id: "fixed-j", kind: "junction", hostEdgeId: "auto-host", anchor: { kind: "fixed", point: { x: 80, y: 0 } } } }).changed).toBe(true)
    expect(engine.dispatch({ type: "createEdge", edge: { id: "branch-fixed", kind: "edge", source: { kind: "junction", junctionId: "fixed-j" }, target: { kind: "point", point: { x: 80, y: 80 } } } }).changed).toBe(true)
    expect(engine.getGeometrySnapshot("branch-fixed")?.path?.[0]).toEqual({ x: 80, y: 0 })
    const depth = engine.getDiagnostics().undoDepth
    expect(engine.dispatch({ type: "createShape", shape: { id: "detour", kind: "shape", shape: "rect", x: 100, y: -20, width: 40, height: 40 } }).changed).toBe(true)
    const route = engine.getGeometrySnapshot("auto-host")?.path ?? []
    expect(route).toContainEqual({ x: 80, y: 0 })
    expect(engine.getScene().entities.edgesById.get("branch-fixed")?.source).toEqual({ kind: "junction", junctionId: "fixed-j" })
    expect(engine.getDiagnostics().undoDepth).toBe(depth + 1)

    const revision = engine.getDocumentRevision()
    const scene = engine.getScene()
    const undoDepth = engine.getDiagnostics().undoDepth
    const rejected = engine.dispatchBatch([{ type: "createShape", shape: { id: "blocks-junction", kind: "shape", shape: "rect", x: 70, y: -10, width: 20, height: 20 } }])
    expect(rejected).toMatchObject({ ok: false, reason: "invalid-command", diagnostic: expect.stringContaining("fixed junction") })
    expect(engine.getScene()).toBe(scene)
    expect(engine.getDocumentRevision()).toBe(revision)
    expect(engine.getDiagnostics().undoDepth).toBe(undoDepth)
  })

  it("preserves route-fraction junction behavior on automatic reroutes", () => {
    const engine = createDiagramEngine({ edges: [
      { id: "route-host", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 200, y: 0 } }, routing: { mode: "auto", terminalLead: 0, clearance: 0 } },
    ], junctions: [{ id: "route-j", kind: "junction", hostEdgeId: "route-host", anchor: { kind: "route", fraction: 0.5 } }] })
    const before = engine.getGeometrySnapshot("route-j")?.point
    expect(before).toEqual({ x: 100, y: 0 })
    expect(engine.dispatch({ type: "createEdge", edge: { id: "route-branch", kind: "edge", source: { kind: "junction", junctionId: "route-j" }, target: { kind: "point", point: { x: 100, y: 80 } } } }).changed).toBe(true)
    expect(engine.dispatch({ type: "createShape", shape: { id: "route-block", kind: "shape", shape: "rect", x: 90, y: -20, width: 20, height: 40 } }).changed).toBe(true)
    const after = engine.getGeometrySnapshot("route-j")?.point
    expect(after).not.toEqual(before)
    expect(engine.getScene().entities.edgesById.get("route-branch")?.source).toEqual({ kind: "junction", junctionId: "route-j" })
  })

  it("enforces maxBends and renders explicit junctions without crossing bridges", () => {
    const obstacle = { id: "block", bounds: { x: 80, y: -20, width: 40, height: 40 } }
    const route = routeOrthogonalConnector({ x: 0, y: 0 }, { x: 200, y: 0 }, { terminalLead: 0, clearance: 5, obstacles: [obstacle], maxBends: 2 })
    expect(route.diagnostics).toEqual([])
    expect(route.path.length - 2).toBeLessThanOrEqual(2)
    expect(routeOrthogonalConnector({ x: 0, y: 0 }, { x: 200, y: 0 }, { terminalLead: 0, clearance: 5, obstacles: [obstacle], maxBends: 1 }).diagnostics).toContainEqual(expect.objectContaining({ code: "bend-limit" }))

    const engine = createDiagramEngine({ edges: [
      { id: "horizontal", kind: "edge", source: { kind: "point", point: { x: 0, y: 40 } }, target: { kind: "point", point: { x: 100, y: 40 } } },
      { id: "vertical", kind: "edge", source: { kind: "point", point: { x: 50, y: 0 } }, target: { kind: "point", point: { x: 50, y: 80 } } },
    ] })
    expect(engine.getConnectorRenderGeometry({ crossingBridge: { radius: 5 } }).find((item) => item.id === "vertical")?.bridges).toHaveLength(1)
    expect(engine.dispatch({ type: "createJunction", junction: { id: "junction", kind: "junction", hostEdgeId: "horizontal", anchor: { kind: "route", fraction: 0.5 } } }).changed).toBe(true)
    expect(engine.getConnectorRenderGeometry({ crossingBridge: { radius: 5 } }).find((item) => item.id === "vertical")?.bridges).toHaveLength(0)
    expect(engine.getConnectorRenderGeometry({ junctionAppearance: "none" }).find((item) => item.id === "horizontal")?.junctions[0]?.appearance).toBe("none")
  })

  it("keeps waypoint drag previews orthogonal and commits the exact canonical route", () => {
    const engine = createDiagramEngine({ edges: [
      { id: "e", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 80 } }, points: [{ x: 100, y: 0 }] },
    ] })
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { enabled: false } })
    expect(interaction.beginEdgeWaypointHandle("e", 0, { id: 1, point: { x: 100, y: 0 } })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 70, y: 30 } })
    const preview = interaction.getPreviewGeometry("e")!.path!
    expect(engine.getScene().entities.edgesById.get("e")?.points).toEqual([{ x: 100, y: 0 }])
    expect(preview).toContainEqual({ x: 70, y: 30 })
    expect(preview.slice(1).every((point, index) => point.x === preview[index]!.x || point.y === preview[index]!.y)).toBe(true)
    interaction.pointerUp({ id: 1, point: { x: 70, y: 30 } })
    expect(engine.getGeometrySnapshot("e")?.path).toEqual(preview)
    expect(engine.getScene().entities.edgesById.get("e")?.points).toEqual(preview.slice(1, -1))
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    engine.dispatch({ type: "undo" })
    expect(engine.getGeometrySnapshot("e")?.path).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }])
    interaction.dispose()
  })

  it("holds a captured connector port through nearby candidates at every zoom and switches after leaving the hold radius", () => {
    for (const zoom of [0.5, 1, 2]) {
      const scale = 1 / zoom
      const engine = createDiagramEngine({
        viewport: { x: 0, y: 0, width: 800, height: 600, zoom },
        nodes: [
          { id: "host-a", kind: "node", x: -2, y: -2, width: 4, height: 4 },
          { id: "host-b", kind: "node", x: 10 * scale - 2, y: -2, width: 4, height: 4 },
        ],
        ports: [
          { id: "port-a", kind: "port", nodeId: "host-a", x: 0, y: 0 },
          { id: "port-b", kind: "port", nodeId: "host-b", x: 10 * scale, y: 0 },
        ],
      })
      const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { tolerancePx: 8, portTolerancePx: 8 } })
      expect(interaction.beginEdgeCreation(`wire-${zoom}`, { id: 1, point: { x: 100, y: 100 } })).toBe(true)
      interaction.pointerMove({ id: 1, point: { x: 2 * scale, y: 0 } })
      expect(interaction.getSnapshot().edgeCreationPreview?.target).toEqual({ kind: "port", portId: "port-a" })
      interaction.pointerMove({ id: 1, point: { x: 6 * scale, y: 0 } })
      expect(interaction.getSnapshot().edgeCreationPreview?.target).toEqual({ kind: "port", portId: "port-a" })
      interaction.pointerMove({ id: 1, point: { x: 14 * scale, y: 0 } })
      expect(interaction.getSnapshot().edgeCreationPreview?.target).toEqual({ kind: "port", portId: "port-b" })
      interaction.cancel()
      expect(engine.getScene().entities.edgesById.size).toBe(0)
      interaction.dispose()
    }
  })

  it("locks the first route axis for a connector gesture and commits the last preview unchanged", () => {
    const engine = createDiagramEngine({ shapes: [
      { id: "corner", kind: "shape", shape: "rect", x: 40, y: 20, width: 30, height: 50 },
    ] })
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { enabled: false } })
    expect(interaction.beginEdgeCreation("stable-wire", { id: 3, point: { x: 0, y: 0 } }, { mode: "auto", terminalLead: 12, clearance: 2 })).toBe(true)
    interaction.pointerMove({ id: 3, point: { x: 100, y: 80 } })
    const firstPlan = interaction.getSnapshot().edgeCreationPreview!
    expect(firstPlan.path[1]?.y).toBe(0)
    interaction.pointerMove({ id: 3, point: { x: 80, y: 100 } })
    const lastPlan = interaction.getSnapshot().edgeCreationPreview!
    expect(lastPlan.path[1]?.y).toBe(0)
    expect(lastPlan.path[1]?.x).toBe(firstPlan.path[1]?.x)
    interaction.pointerUp({ id: 3, point: { x: 80, y: 100 } })
    expect(engine.getGeometrySnapshot("stable-wire")?.path).toEqual(lastPlan.path)
    expect(engine.getScene().entities.edgesById.get("stable-wire")?.routing).toMatchObject({ routeHint: firstPlan.path[1], waypoints: [] })
    const restored = createDiagramEngine(deserializeScene(engine.serialize()))
    expect(restored.getGeometrySnapshot("stable-wire")?.path).toEqual(lastPlan.path)
    expect(engine.getDiagnostics().undoDepth).toBe(1)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.has("stable-wire")).toBe(false)
    interaction.dispose()
  })

  it("does not silently replace a captured port deleted during a connector gesture", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "host-a", kind: "node", x: -2, y: -2, width: 4, height: 4 },
        { id: "host-b", kind: "node", x: 10, y: -2, width: 4, height: 4 },
      ],
      ports: [
        { id: "port-a", kind: "port", nodeId: "host-a", x: 0, y: 0 },
        { id: "port-b", kind: "port", nodeId: "host-b", x: 10, y: 0 },
      ],
    })
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { tolerancePx: 8 } })
    expect(interaction.beginEdgeCreation("wire", { id: 4, point: { x: 100, y: 100 } })).toBe(true)
    interaction.pointerMove({ id: 4, point: { x: 1, y: 0 } })
    expect(interaction.getSnapshot().edgeCreationPreview?.target).toEqual({ kind: "port", portId: "port-a" })
    expect(engine.dispatch({ type: "deleteEntities", ids: ["port-a"] }).changed).toBe(true)
    interaction.pointerMove({ id: 4, point: { x: 9, y: 0 } })
    expect(interaction.getSnapshot().edgeCreationPreview).toMatchObject({ target: { kind: "port", portId: "port-a" }, diagnostics: [{ code: "no-route" }] })
    const historyDepth = engine.getDiagnostics().undoDepth
    interaction.pointerUp({ id: 4, point: { x: 9, y: 0 } })
    expect(engine.getScene().entities.edgesById.has("wire")).toBe(false)
    expect(engine.getDiagnostics().undoDepth).toBe(historyDepth)
    interaction.dispose()
  })

  it("chooses the nearest screen-space target when a port and connector compete", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "host", kind: "node", x: -2, y: -2, width: 4, height: 4 }],
      ports: [{ id: "port", kind: "port", nodeId: "host", x: 0, y: 0 }],
      edges: [{ id: "trunk", kind: "edge", source: { kind: "point", point: { x: -20, y: 1 } }, target: { kind: "point", point: { x: 20, y: 1 } } }],
    })
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { tolerancePx: 8, connectorTolerancePx: 8 } })
    expect(interaction.beginEdgeCreation("branch", { id: 5, point: { x: 100, y: 100 } })).toBe(true)
    interaction.pointerMove({ id: 5, point: { x: 0, y: 1 }, shiftKey: true })
    expect(interaction.getSnapshot().edgeCreationPreview?.target.kind).toBe("junction")
    expect(interaction.getSnapshot().snapResult).toMatchObject({ source: "connector", targetId: "trunk" })
    interaction.cancel()
    interaction.dispose()
  })

  it("shows a changed route after document edits and requires a fresh confirmation", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "host", kind: "node", x: 0, y: 0, width: 100, height: 10 }],
      ports: [{ id: "target-port", kind: "port", nodeId: "host", x: 50, y: 0 }],
    })
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback(), snap: { tolerancePx: 8 } })
    expect(interaction.beginEdgeCreation("wire", { id: 6, point: { x: 0, y: 0 } }, { mode: "auto" })).toBe(true)
    interaction.pointerMove({ id: 6, point: { x: 50, y: 0 } })
    expect(interaction.getSnapshot().edgeCreationPreview?.target).toEqual({ kind: "port", portId: "target-port" })
    engine.dispatch({ type: "moveEntities", ids: ["host"], delta: { x: 10, y: 0 } })
    const historyDepthAfterDocumentChange = engine.getDiagnostics().undoDepth
    interaction.pointerUp({ id: 6, point: { x: 50, y: 0 } })
    expect(engine.getScene().entities.edgesById.has("wire")).toBe(false)
    expect(interaction.getSnapshot().edgeCreationPreview).toMatchObject({ target: { kind: "port", portId: "target-port" }, commitBlocked: "document-changed" })
    expect(engine.getDiagnostics().undoDepth).toBe(historyDepthAfterDocumentChange)
    interaction.pointerDown({ id: 6, point: { x: 60, y: 0 } })
    interaction.pointerUp({ id: 6, point: { x: 60, y: 0 } })
    expect(engine.getScene().entities.edgesById.get("wire")?.target).toEqual({ kind: "port", portId: "target-port" })
    expect(engine.getDiagnostics().undoDepth).toBe(historyDepthAfterDocumentChange + 1)
    interaction.dispose()
  })

  it("uses simple orthogonal families for interactive connectors and preserves preview geometry", () => {
    const straight = routeOrthogonalConnector({ x: 0, y: 0 }, { x: 100, y: 0 }, { strategy: "simple" })
    expect(straight.path).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }])
    expect(straight.points).toEqual([])
    const elbow = routeOrthogonalConnector({ x: 0, y: 0 }, { x: 100, y: 60 }, { strategy: "simple" })
    expect(elbow.path).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }])
    expect(elbow.diagnostics).toEqual([])
    const z = routeOrthogonalConnector({ x: 0, y: 0 }, { x: 100, y: 60 }, { strategy: "simple", sourceDirection: "east", targetDirection: "west" })
    expect(z.path).toHaveLength(4)
    expect(z.path[1]?.y).toBe(0)
    expect(z.path[2]?.y).toBe(60)
    expect(z.path.every((point, index) => index === 0 || point.x === z.path[index - 1]!.x || point.y === z.path[index - 1]!.y)).toBe(true)
    const u = routeOrthogonalConnector({ x: 0, y: 0 }, { x: 100, y: 60 }, { strategy: "simple", sourceDirection: "east", targetDirection: "east" })
    expect(u.path).toEqual([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 60 }, { x: 100, y: 60 }])
    expect(routeOrthogonalConnector({ x: 0, y: 0 }, { x: 100, y: 60 }, { strategy: "simple", sourceDirection: "east", targetDirection: "east" }).path).toEqual(u.path)
    expect(routeOrthogonalConnector({ x: 10, y: 10 }, { x: 10, y: 10 }, { strategy: "simple", sourceDirection: "east" }).diagnostics[0]?.code).toBe("no-route")
    expect(() => routeOrthogonalConnector({ x: Number.NaN, y: 0 }, { x: 100, y: 0 }, { strategy: "simple" })).toThrow(RangeError)

    const engine = createDiagramEngine()
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(interaction.beginEdgeCreation("free-wire", { id: 1, point: { x: 0, y: 0 } })).toBe(true)
    interaction.pointerMove({ id: 1, point: { x: 100, y: 0 } })
    const preview = interaction.getSnapshot().edgeCreationPreview!
    expect(preview.path).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }])
    interaction.pointerUp({ id: 1, point: { x: 100, y: 0 } })
    expect(engine.getGeometrySnapshot("free-wire")?.path).toEqual(preview.path)
    expect(engine.getScene().entities.edgesById.get("free-wire")?.routing).toMatchObject({ mode: "auto", strategy: "simple" })
    interaction.dispose()
  })

  it("keeps exact alignment distinct from intentional micro-offsets and preserves route ownership", () => {
    expect(routeOrthogonalConnector({ x: 0, y: 0 }, { x: 100, y: 0 }, { strategy: "simple" }).path).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }])
    expect(routeOrthogonalConnector({ x: 0, y: 0 }, { x: 0, y: 100 }, { strategy: "simple" }).path).toEqual([{ x: 0, y: 0 }, { x: 0, y: 100 }])
    const microOffset = routeOrthogonalConnector({ x: 0, y: 0 }, { x: 100, y: 0.000001 }, { strategy: "simple" })
    expect(microOffset.path).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 0.000001 }])
    expect(microOffset.path.every((point, index) => index === 0 || point.x === microOffset.path[index - 1]!.x || point.y === microOffset.path[index - 1]!.y)).toBe(true)
    const manual = resolveManualOrthogonalPath({ x: 0, y: 0 }, [{ x: 40, y: 0 }, { x: 40, y: 30 }, { x: 80, y: 30 }], { x: 100, y: 30 })
    expect(manual).toEqual([{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 100, y: 30 }])
  })

  it("simplifies attached automatic routes on alignment, expands them when moved away, and does not drift", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "source-host", kind: "node", x: 0, y: 0, width: 20, height: 20 },
        { id: "target-host", kind: "node", x: 100, y: 30, width: 20, height: 20 },
      ],
      ports: [
        { id: "source-port", kind: "port", nodeId: "source-host", x: 20, y: 10 },
        { id: "target-port", kind: "port", nodeId: "target-host", x: 0, y: 10 },
      ],
      edges: [{ id: "attached-auto", kind: "edge", source: { kind: "port", portId: "source-port" }, target: { kind: "port", portId: "target-port" }, routing: { mode: "auto", strategy: "simple", terminalLead: 0 } }],
    })
    const route = () => engine.getGeometrySnapshot("attached-auto")!.path!
    expect(route().length).toBeGreaterThan(2)
    engine.dispatch({ type: "moveEntities", ids: ["target-host"], delta: { x: 0, y: -30 } })
    expect(route()).toEqual([{ x: 20, y: 10 }, { x: 100, y: 10 }])
    for (let index = 0; index < 20; index += 1) {
      engine.dispatch({ type: "moveEntities", ids: ["target-host"], delta: { x: 0, y: 30 } })
      expect(route().length).toBeGreaterThan(2)
      engine.dispatch({ type: "moveEntities", ids: ["target-host"], delta: { x: 0, y: -30 } })
      expect(route()).toEqual([{ x: 20, y: 10 }, { x: 100, y: 10 }])
      expect(engine.getScene().entities.nodesById.get("target-host")?.y).toBe(0)
    }
  })

  it("changes a simple automatic route to manual ownership on segment drag", () => {
    const engine = createDiagramEngine({ edges: [{ id: "wire", kind: "edge", source: { kind: "point", point: { x: 0, y: 0 } }, target: { kind: "point", point: { x: 100, y: 60 } }, routing: { mode: "auto", strategy: "simple", terminalLead: 0 } }] })
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    const original = engine.getGeometrySnapshot("wire")!.path!
    expect(original).toHaveLength(3)
    const segmentIndex = original[0]!.y === original[1]!.y ? 0 : 1
    const start = original[segmentIndex]!, end = original[segmentIndex + 1]!
    const midpoint = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
    expect(interaction.beginEdgeSegmentHandle("wire", segmentIndex, { id: 2, point: midpoint })).toBe(true)
    interaction.pointerMove({ id: 2, point: { x: midpoint.x, y: midpoint.y + (segmentIndex === 0 ? 20 : 0), } })
    const preview = interaction.getSnapshot().edgeSegmentPreview!
    expect(preview.path.every((point, index) => index === 0 || point.x === preview.path[index - 1]!.x || point.y === preview.path[index - 1]!.y)).toBe(true)
    interaction.pointerUp({ id: 2, point: { x: midpoint.x, y: midpoint.y + (segmentIndex === 0 ? 20 : 0) } })
    expect(engine.getScene().entities.edgesById.get("wire")?.routing?.mode).toBe("manual")
    expect(engine.getGeometrySnapshot("wire")?.path).toEqual(preview.path)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.edgesById.get("wire")?.routing?.mode).toBe("auto")
    expect(engine.getGeometrySnapshot("wire")?.path).toEqual(original)
    interaction.dispose()
  })

  it("keeps manual route interiors stable and repairs endpoint legs when an attached host moves", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "source", kind: "node", x: 0, y: 0, width: 20, height: 20 }, { id: "target", kind: "node", x: 200, y: 0, width: 20, height: 20 }],
      ports: [{ id: "source-port", kind: "port", nodeId: "source", x: 20, y: 10 }, { id: "target-port", kind: "port", nodeId: "target", x: 0, y: 10 }],
      edges: [{ id: "manual-wire", kind: "edge", source: { kind: "port", portId: "source-port" }, target: { kind: "port", portId: "target-port" }, points: [{ x: 80, y: 10 }, { x: 80, y: 40 }, { x: 120, y: 40 }, { x: 120, y: 10 }], routing: { mode: "manual" } }],
    })
    engine.dispatch({ type: "moveNode", id: "source", delta: { x: 0, y: 20 } })
    const path = engine.getGeometrySnapshot("manual-wire")!.path!
    expect(path[0]).toEqual({ x: 20, y: 30 })
    expect(path).toEqual([{ x: 20, y: 30 }, { x: 80, y: 30 }, { x: 80, y: 40 }, { x: 120, y: 40 }, { x: 120, y: 10 }, { x: 200, y: 10 }])
    expect(path.at(-1)).toEqual({ x: 200, y: 10 })
    expect(path.every((point, index) => index === 0 || point.x === path[index - 1]!.x || point.y === path[index - 1]!.y)).toBe(true)
    expect(engine.getScene().entities.edgesById.get("manual-wire")?.points).toEqual([{ x: 80, y: 10 }, { x: 80, y: 40 }, { x: 120, y: 40 }, { x: 120, y: 10 }])
  })

  it("creates a pointer-drawn multi-bend route on pointer up and commits the last preview", () => {
    const engine = createDiagramEngine()
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(interaction.beginEdgeCreation("gesture-wire", { id: 40, point: { x: 0, y: 0 } }, { strategy: "simple" })).toBe(true)
    interaction.pointerMove({ id: 40, point: { x: 100, y: 0 } })
    expect(interaction.getSnapshot().edgeCreationPreview?.path).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }])
    interaction.pointerMove({ id: 40, point: { x: 100, y: 60 } })
    expect(interaction.getSnapshot().edgeCreationPreview?.path).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }])
    interaction.pointerMove({ id: 40, point: { x: 180, y: 60 } })
    const preview = interaction.getSnapshot().edgeCreationPreview!.path
    expect(preview).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 180, y: 60 }])
    interaction.pointerUp({ id: 40, point: { x: 180, y: 60 } })
    expect(engine.getGeometrySnapshot("gesture-wire")?.path).toEqual(preview)
    expect(engine.getScene().entities.edgesById.get("gesture-wire")?.routing?.mode).toBe("manual")
    interaction.dispose()
  })

  it("routes directional ports with outward terminal constraints and resolves transformed directions", () => {
    const engine = createDiagramEngine({
      nodes: [
        { id: "source-host", kind: "node", x: 0, y: 0, width: 20, height: 20 },
        { id: "target-host", kind: "node", x: 100, y: 40, width: 20, height: 20 },
        { id: "rotated-host", kind: "node", x: 200, y: 0, width: 20, height: 20, rotation: 90 },
      ],
      ports: [
        { id: "east-port", kind: "port", nodeId: "source-host", x: 20, y: 10, direction: "east" },
        { id: "west-port", kind: "port", nodeId: "target-host", x: 0, y: 10, direction: "west" },
        { id: "auto-port", kind: "port", nodeId: "rotated-host", x: 20, y: 10, direction: "auto" },
      ],
      edges: [{ id: "directional", kind: "edge", source: { kind: "port", portId: "east-port" }, target: { kind: "port", portId: "west-port" }, routing: { mode: "auto", strategy: "simple" } }],
    })
    const entities = engine.getScene().entities
    const points = resolveEdgePath(entities.edgesById.get("directional")!, entities)
    expect(points[0]).toEqual({ x: 20, y: 10 })
    expect(points.at(-1)).toEqual({ x: 100, y: 50 })
    expect(points[1]!.x).toBeGreaterThan(points[0]!.x)
    expect(points.at(-2)!.x).toBeLessThan(points.at(-1)!.x)
    const aligned = createDiagramEngine({
      nodes: [{ id: "a", kind: "node", x: 0, y: 0, width: 20, height: 20 }, { id: "b", kind: "node", x: 100, y: 0, width: 20, height: 20 }],
      ports: [{ id: "a-east", kind: "port", nodeId: "a", x: 20, y: 10, direction: "east" }, { id: "b-west", kind: "port", nodeId: "b", x: 0, y: 10, direction: "west" }],
      edges: [{ id: "aligned", kind: "edge", source: { kind: "port", portId: "a-east" }, target: { kind: "port", portId: "b-west" }, routing: { mode: "auto", strategy: "simple" } }],
    })
    expect(resolveEdgePath(aligned.getScene().entities.edgesById.get("aligned")!, aligned.getScene().entities)).toEqual([{ x: 20, y: 10 }, { x: 100, y: 10 }])
    const beforeDirectionChange = resolveEdgePath(entities.edgesById.get("directional")!, entities)
    expect(resolvePortWorldDirection(entities.portsById.get("auto-port")!, entities)).toBe("south")
    expect(engine.dispatch({ type: "setPortDirection", id: "east-port", direction: "south" }).changed).toBe(true)
    expect(engine.getScene().entities.portsById.get("east-port")?.direction).toBe("south")
    expect(resolveEdgePath(engine.getScene().entities.edgesById.get("directional")!, engine.getScene().entities)).not.toEqual(beforeDirectionChange)
    engine.dispatch({ type: "undo" })
    expect(engine.getScene().entities.portsById.get("east-port")?.direction).toBe("east")
    const restored = createDiagramEngine(deserializeScene(engine.serialize()))
    expect(restored.getScene().entities.portsById.get("east-port")?.direction).toBe("east")
  })

  it("updates a Port anchor atomically without replacing its identity, ownership, or attachments", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "anchor-host", kind: "node", x: 10, y: 20, width: 100, height: 80 }],
      ports: [{ id: "stable-port", kind: "port", nodeId: "anchor-host", x: 100, y: 40, direction: "east", metadata: { tag: "kept" } }],
      edges: [{ id: "attached", kind: "edge", source: { kind: "port", portId: "stable-port" }, target: { kind: "point", point: { x: 180, y: 60 } } }],
    })
    const originalPort = engine.getScene().entities.portsById.get("stable-port")!
    const originalEdge = engine.getScene().entities.edgesById.get("attached")!
    expect(engine.dispatch({ type: "setPortAnchor", id: "stable-port", anchor: { kind: "local", x: 100, y: 10 } }).changed).toBe(true)
    expect(engine.getScene().entities.portsById.get("stable-port")).toMatchObject({ id: "stable-port", nodeId: "anchor-host", x: 100, y: 10, direction: "east", metadata: { tag: "kept" } })
    expect(engine.getScene().entities.edgesById.get("attached")?.source).toEqual(originalEdge.source)
    expect(engine.dispatch({ type: "undo" }).changed).toBe(true)
    expect(engine.getScene().entities.portsById.get("stable-port")).toEqual(originalPort)
    expect(engine.dispatch({ type: "redo" }).changed).toBe(true)
    expect(engine.getScene().entities.portsById.get("stable-port")?.y).toBe(10)
    expect(createDiagramEngine(deserializeScene(engine.serialize())).getScene().entities.portsById.get("stable-port")?.y).toBe(10)
  })

  it("rejects invalid Port anchors without changing scene or history", () => {
    const engine = createDiagramEngine({ nodes: [{ id: "anchor-host", kind: "node", x: 0, y: 0, width: 20, height: 20 }], ports: [{ id: "p", kind: "port", nodeId: "anchor-host", x: 10, y: 10 }] })
    const before = engine.getScene()
    const revision = before.revision
    expect(engine.dispatch({ type: "setPortAnchor", id: "p", anchor: { kind: "route", fraction: 0.5 } }).changed).toBe(false)
    expect(engine.getScene()).toBe(before)
    expect(engine.getScene().revision).toBe(revision)
    expect(engine.dispatch({ type: "undo" }).changed).toBe(false)
  })

  it("accepts local, vertex, and route anchors for their existing host kinds", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "local-host", kind: "node", x: 0, y: 0, width: 40, height: 40, rotation: 45, flipX: true, transformOrigin: { mode: "absolute", x: 4, y: 9 } }],
      shapes: [{ id: "vertex-host", kind: "shape", shape: "line", x: 60, y: 0, width: 40, height: 40, points: [{ x: 0, y: 0 }, { x: 20, y: 10 }, { x: 40, y: 40 }] }],
      edges: [{ id: "route-host", kind: "edge", source: { kind: "point", point: { x: 120, y: 0 } }, target: { kind: "point", point: { x: 220, y: 0 } } }],
      ports: [
        { id: "local-port", kind: "port", hostId: "local-host", anchor: { kind: "local", x: 10, y: 10 }, metadata: { key: "kept" } },
        { id: "vertex-port", kind: "port", hostId: "vertex-host", anchor: { kind: "vertex", index: 0 } },
        { id: "route-port", kind: "port", hostId: "route-host", anchor: { kind: "route", fraction: 0.25 } },
      ],
    })
    expect(engine.dispatchBatch([
      { type: "setPortAnchor", id: "local-port", anchor: { kind: "local", x: 30, y: 20 } },
      { type: "setPortAnchor", id: "vertex-port", anchor: { kind: "vertex", index: 2 } },
      { type: "setPortAnchor", id: "route-port", anchor: { kind: "route", fraction: 0.75 } },
    ]).changed).toBe(true)
    expect(engine.getScene().entities.portsById.get("local-port")).toMatchObject({ hostId: "local-host", anchor: { kind: "local", x: 30, y: 20 }, metadata: { key: "kept" } })
    expect(engine.getScene().entities.portsById.get("vertex-port")?.anchor).toEqual({ kind: "vertex", index: 2 })
    expect(engine.getScene().entities.portsById.get("route-port")?.anchor).toEqual({ kind: "route", fraction: 0.75 })
    expect(engine.dispatch({ type: "undo" }).changed).toBe(true)
    expect(engine.getScene().entities.portsById.get("route-port")?.anchor).toEqual({ kind: "route", fraction: 0.25 })
  })

  it("previews and commits a Port repositioning as one undoable gesture", () => {
    const engine = createDiagramEngine({ nodes: [{ id: "host", kind: "node", x: 10, y: 20, width: 100, height: 80 }], ports: [{ id: "port", kind: "port", nodeId: "host", x: 100, y: 40 }] })
    const interaction = createDiagramInteractionController(engine, { scheduleFrame: (callback) => callback() })
    expect(interaction.beginPortAnchorEdit("port", { id: 3, point: { x: 110, y: 60 } })).toBe(true)
    interaction.pointerMove({ id: 3, point: { x: 80, y: 50 } })
    expect(interaction.getSnapshot().portAnchorEditPreview).toMatchObject({ id: "port", hostId: "host", anchor: { kind: "local", x: 70, y: 30 }, point: { x: 80, y: 50 }, valid: true })
    interaction.pointerUp({ id: 3, point: { x: 80, y: 50 } })
    expect(engine.getScene().entities.portsById.get("port")).toMatchObject({ x: 70, y: 30 })
    expect(engine.dispatch({ type: "undo" }).changed).toBe(true)
    expect(engine.getScene().entities.portsById.get("port")).toMatchObject({ x: 100, y: 40 })
    interaction.dispose()
  })

  it("repositions a legacy Port through nested rotated and reflected host transforms", () => {
    const initial: DiagramSceneInput = {
      groups: [{ id: "outer", kind: "group", childIds: ["inner"], x: 30, y: 20, rotation: 25, flipX: true, transformOrigin: { mode: "absolute", x: 10, y: 15 } }, { id: "inner", kind: "group", childIds: ["host"], x: 5, y: 8, rotation: -15, flipY: true }],
      nodes: [{ id: "host", kind: "node", x: 100, y: 60, width: 100, height: 70, rotation: 35, flipX: true, transformOrigin: { mode: "absolute", x: 20, y: 12 } }],
      ports: [{ id: "nested-port", kind: "port", nodeId: "host", x: 10, y: 10 }],
    }
    const engine = createDiagramEngine(initial)
    const expected = createDiagramEngine({ ...initial, ports: [{ id: "nested-port", kind: "port", nodeId: "host", x: 60, y: 35 }] })
    const start = engine.getGeometrySnapshot("nested-port")!.point!
    const target = expected.getGeometrySnapshot("nested-port")!.point!
    const interaction = createDiagramInteractionController(engine, { snap: { enabled: false }, scheduleFrame: (callback) => callback() })
    expect(interaction.beginPortAnchorEdit("nested-port", { id: 11, point: start })).toBe(true)
    interaction.pointerMove({ id: 11, point: target })
    const preview = interaction.getSnapshot().portAnchorEditPreview!
    expect(preview.anchor).toMatchObject({ kind: "local" })
    if (preview.anchor.kind !== "local") throw new Error("expected a local Port anchor")
    expect(preview.anchor.x).toBeCloseTo(60, 9)
    expect(preview.anchor.y).toBeCloseTo(35, 9)
    expect(preview.point.x).toBeCloseTo(target.x, 9)
    expect(preview.point.y).toBeCloseTo(target.y, 9)
    expect(preview.valid).toBe(true)
    interaction.pointerUp({ id: 11, point: target })
    expect(engine.getGeometrySnapshot("nested-port")?.point).toEqual(preview.point)
    interaction.dispose()
  })

  it("infers only unambiguous auto boundary directions and keeps omitted legacy ports unrestricted", () => {
    const engine = createDiagramEngine({ nodes: [{ id: "n", kind: "node", x: 0, y: 0, width: 20, height: 20 }], ports: [
      { id: "west", kind: "port", nodeId: "n", x: 0, y: 10, direction: "auto" },
      { id: "corner", kind: "port", nodeId: "n", x: 0, y: 0, direction: "auto" },
      { id: "legacy", kind: "port", nodeId: "n", x: 20, y: 10 },
    ] })
    const ports = engine.getScene().entities.portsById
    expect(resolvePortWorldDirection(ports.get("west")!, engine.getScene().entities)).toBe("west")
    expect(resolvePortWorldDirection(ports.get("corner")!, engine.getScene().entities)).toBe("any")
    expect(resolvePortWorldDirection(ports.get("legacy")!, engine.getScene().entities)).toBe("any")
    const routed = createDiagramEngine({
      nodes: [{ id: "route-a", kind: "node", x: 0, y: 0, width: 30, height: 30 }, { id: "route-b", kind: "node", x: 200, y: 100, width: 30, height: 30 }],
      ports: [{ id: "route-east", kind: "port", nodeId: "route-a", x: 30, y: 15, direction: "auto" }, { id: "route-west", kind: "port", nodeId: "route-b", x: 0, y: 15, direction: "auto" }],
      edges: [{ id: "auto-boundary-route", kind: "edge", source: { kind: "port", portId: "route-east" }, target: { kind: "port", portId: "route-west" }, routing: { mode: "auto", strategy: "simple", terminalLead: 0 } }],
    })
    const path = resolveEdgePath(routed.getScene().entities.edgesById.get("auto-boundary-route")!, routed.getScene().entities)
    expect(path).toHaveLength(4)
    expect(path[1]!.x).toBeGreaterThan(path[0]!.x)
    expect(path[3]!.x).toBeGreaterThan(path[2]!.x)
  })

  it("composes port directions through nested retained transforms and rejects non-cardinal results", () => {
    const nested = createDiagramEngine({
      nodes: [{ id: "leaf", kind: "node", x: 20, y: 20, width: 40, height: 20 }],
      groups: [
        { id: "inner", kind: "group", childIds: ["leaf"], x: 5, y: 3, rotation: 90 },
        { id: "outer", kind: "group", childIds: ["inner"], x: -2, y: 4, rotation: 90 },
      ],
      ports: [{ id: "leaf-east", kind: "port", nodeId: "leaf", x: 40, y: 10, direction: "east" }],
    })
    expect(resolvePortWorldDirection(nested.getScene().entities.portsById.get("leaf-east")!, nested.getScene().entities)).toBe("west")
    const angled = createDiagramEngine({ nodes: [{ id: "angled", kind: "node", x: 0, y: 0, width: 20, height: 20, rotation: 30 }], ports: [{ id: "angled-port", kind: "port", nodeId: "angled", x: 20, y: 10, direction: "east" }] })
    expect(resolvePortWorldDirection(angled.getScene().entities.portsById.get("angled-port")!, angled.getScene().entities)).toBeNull()
  })

  it("keeps directional automatic connectors routable when source and target hosts pass each other", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "host-a", kind: "node", x: 500, y: 0, width: 30, height: 30 }, { id: "host-b", kind: "node", x: 100, y: 100, width: 30, height: 30 }],
      ports: [{ id: "a-east", kind: "port", nodeId: "host-a", x: 30, y: 15, direction: "auto" }, { id: "b-west", kind: "port", nodeId: "host-b", x: 0, y: 15, direction: "auto" }],
      edges: [{ id: "passed-hosts", kind: "edge", source: { kind: "port", portId: "a-east" }, target: { kind: "port", portId: "b-west" }, routing: { mode: "auto", strategy: "simple", terminalLead: 0 } }],
    })
    const entities = engine.getScene().entities
    const path = resolveEdgePath(entities.edgesById.get("passed-hosts")!, entities)
    expect(path.length).toBeGreaterThanOrEqual(6)
    expect(path[1]!.x).toBeGreaterThan(path[0]!.x)
    expect(path.at(-2)!.x).toBeLessThan(path.at(-1)!.x)
    expect(path.every((point, index) => index === 0 || point.x === path[index - 1]!.x || point.y === path[index - 1]!.y)).toBe(true)
  })

  it("routes aligned ports facing away from each other around the hosts instead of through them", () => {
    const engine = createDiagramEngine({
      nodes: [{ id: "host-a", kind: "node", x: 500, y: 0, width: 30, height: 30 }, { id: "host-b", kind: "node", x: 100, y: 0, width: 30, height: 30 }],
      ports: [{ id: "a-east", kind: "port", nodeId: "host-a", x: 30, y: 15, direction: "auto" }, { id: "b-west", kind: "port", nodeId: "host-b", x: 0, y: 15, direction: "auto" }],
      edges: [{ id: "aligned-passed-hosts", kind: "edge", source: { kind: "port", portId: "a-east" }, target: { kind: "port", portId: "b-west" }, routing: { mode: "auto", strategy: "simple", terminalLead: 0 } }],
    })
    const entities = engine.getScene().entities
    const path = resolveEdgePath(entities.edgesById.get("aligned-passed-hosts")!, entities)

    expect(path[0]).toEqual({ x: 530, y: 15 })
    expect(path.at(-1)).toEqual({ x: 100, y: 15 })
    expect(path[1]!.x).toBeGreaterThan(path[0]!.x)
    expect(path.at(-2)!.x).toBeLessThan(path.at(-1)!.x)
    expect(path.some((point) => point.y !== 15)).toBe(true)
    expect(path.every((point, index) => index === 0 || point.x === path[index - 1]!.x || point.y === path[index - 1]!.y)).toBe(true)
    const hosts = [{ x: 500, y: 0, width: 30, height: 30 }, { x: 100, y: 0, width: 30, height: 30 }]
    for (let index = 1; index < path.length; index += 1) {
      const start = path[index - 1]!, end = path[index]!
      for (const host of hosts) {
        const crossesInterior = start.y === end.y
          ? start.y > host.y && start.y < host.y + host.height && Math.max(Math.min(start.x, end.x), host.x) < Math.min(Math.max(start.x, end.x), host.x + host.width)
          : start.x > host.x && start.x < host.x + host.width && Math.max(Math.min(start.y, end.y), host.y) < Math.min(Math.max(start.y, end.y), host.y + host.height)
        expect(crossesInterior).toBe(false)
      }
    }
  })
})

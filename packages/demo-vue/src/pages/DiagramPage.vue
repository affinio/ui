<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue"
import {
  getSvgEntityProps,
  DiagramBezierOverlay,
  useDiagramEngine,
  useDiagramPointerController,
  useDiagramSelection,
  useDiagramViewport,
  useDiagramVisibleEntities,
  type DiagramInteractionPreviewMode,
  type DiagramRenderEntity,
} from "@affino/diagram-vue"
import { createCircularArc, createEntityGeometry, pathContourSvg, subtractRectFromCircle, trimAndJoinLines, trimCircleOutsideRect, trimLineByCrossing, trimSelectionByStroke, type DiagramClipboard, type DiagramGeometry, type DiagramPathContour, type DiagramPoint, type DiagramSceneInput, type DiagramShape, type DiagramSweepTrimResult } from "@affino/diagram-core"
import { beginDiagramHandleInteraction } from "./diagramHandleInteractions"
import { useDiagramCanvasGestures } from "./useDiagramCanvasGestures"
import TextOrientationPoliciesDemo from "./TextOrientationPoliciesDemo.vue"
import TransformOriginDemo from "./TransformOriginDemo.vue"

const stageRef = ref<HTMLElement | null>(null)
const clipboard = ref<DiagramClipboard | null>(null)
const geometryMode = ref<"arc" | "trim-line" | "trim-circle" | "join" | "subtract" | null>(null)
const arcPoints = ref<DiagramPoint[]>([])
const operationPointer = ref<DiagramPoint | null>(null)
const joinShoulders = ref<DiagramPoint[]>([])
const trimStroke = ref<DiagramPoint[]>([])
const trimStrokeActive = ref(false)
const geometryMessage = ref("")
const interactionPreviewMode = ref<DiagramInteractionPreviewMode>("live")
let nextGeometryId = 1
let trimStrokePointerId: number | null = null
let trimStrokeDocumentRevision: number | null = null
let trimStrokeTargetIds: string[] = []
type DirectHandleDrag = { kind: "origin"; id: string; pointerId: number; point: DiagramPoint } | { kind: "corner-radius"; id: string; pointerId: number; radius: number }
const directHandleDrag = ref<DirectHandleDrag | null>(null)

const GRID_COLUMNS = 40
const GENERATED_NODE_COUNT = 1000
const WORLD_BOUNDS = Object.freeze({ x: -80, y: -80, width: 6200, height: 3400 })
const MIN_ZOOM = 0.05
const MAX_ZOOM = 2.4

const generatedNodes = Array.from({ length: GENERATED_NODE_COUNT }, (_, index) => {
  const column = index % GRID_COLUMNS
  const row = Math.floor(index / GRID_COLUMNS)
  return {
    id: `node-${index}`,
    kind: "node" as const,
    x: 60 + column * 150,
    y: 60 + row * 125,
    width: 104,
    height: 58,
    portIds: [`port-${index}`],
    metadata: { label: `Bay ${index + 1}` },
  }
})
const previewFixtureNodes = [
  { id: "preview-connected-a", kind: "node" as const, x: 500, y: 250, width: 94, height: 56, portIds: ["preview-connected-port-a"] },
  { id: "preview-connected-b", kind: "node" as const, x: 700, y: 335, width: 94, height: 56, portIds: ["preview-connected-port-b"] },
]

const generatedPorts = [...generatedNodes.map((node, index) => ({
  id: `port-${index}`,
  kind: "port" as const,
  nodeId: node.id,
  x: 104,
  y: 29,
})),
  { id: "preview-connected-port-a", kind: "port" as const, nodeId: "preview-connected-a", x: 94, y: 28, direction: "east" as const },
  { id: "preview-connected-port-b", kind: "port" as const, nodeId: "preview-connected-b", x: 0, y: 28, direction: "west" as const },
]

const generatedEdges = [...Array.from({ length: GENERATED_NODE_COUNT - 1 }, (_, index) => ({
  id: `edge-${index}`,
  kind: "edge" as const,
  source: { kind: "port" as const, portId: `port-${index}` },
  target: { kind: "port" as const, portId: `port-${index + 1}` },
})), { id: "preview-connected-edge", kind: "edge" as const, source: { kind: "port" as const, portId: "preview-connected-port-a" }, target: { kind: "port" as const, portId: "preview-connected-port-b" } }]

const generatedTexts = generatedNodes.map((node, index) => ({
  id: `label-${index}`,
  kind: "text" as const,
  x: node.x + 16,
  y: node.y + 20,
  text: `Bay ${index + 1}`,
  width: 72,
  height: 18,
}))

const generatedShapes = [...Array.from({ length: Math.ceil(GENERATED_NODE_COUNT / GRID_COLUMNS) }, (_, row) => ({
  id: `bus-${row}`,
  kind: "shape" as const,
  shape: "rect",
  x: 36,
  y: 84 + row * 125,
  width: GRID_COLUMNS * 150,
  height: 6,
})),
  { id: "preview-simple", kind: "shape" as const, shape: "rect", x: 500, y: 95, width: 92, height: 58 },
  { id: "preview-path", kind: "shape" as const, shape: "line", x: 800, y: 150, width: 120, height: 90, points: [{ x: 0, y: 0 }, { x: 55, y: 62 }, { x: 120, y: 8 }] },
  { id: "preview-nested-a", kind: "shape" as const, shape: "rect", x: 500, y: 435, width: 70, height: 46 },
  { id: "preview-nested-b", kind: "shape" as const, shape: "rect", x: 600, y: 435, width: 70, height: 46 },
  { id: "preview-nested-c", kind: "shape" as const, shape: "rect", x: 700, y: 435, width: 70, height: 46 },
  { id: "preview-multi-a", kind: "shape" as const, shape: "ellipse", x: 500, y: 525, width: 54, height: 54 },
  { id: "preview-multi-b", kind: "shape" as const, shape: "ellipse", x: 590, y: 535, width: 54, height: 54 },
]

const initialScene: DiagramSceneInput = {
  ports: generatedPorts,
  edges: generatedEdges,
  nodes: [...generatedNodes, ...previewFixtureNodes],
  texts: generatedTexts,
  shapes: generatedShapes,
  groups: [
    { id: "preview-nested-inner", kind: "group", childIds: ["preview-nested-a", "preview-nested-b"] },
    { id: "preview-nested-outer", kind: "group", childIds: ["preview-nested-inner", "preview-nested-c"], rotation: 0 },
  ],
  viewport: { x: 0, y: 0, width: 980, height: 420, zoom: 1 },
}

const diagram = useDiagramEngine(initialScene)
const selection = useDiagramSelection(diagram)
const viewport = useDiagramViewport(diagram, { element: stageRef })
const pointer = useDiagramPointerController(diagram, {
  portSelectionBehavior: "port",
  snap: { endpointMode: "reattach", ortho: false },
  toWorldPoint,
  setPointerCapture: (event) => (event.currentTarget as Element | null)?.setPointerCapture?.(event.pointerId),
  releasePointerCapture: (event) => (event.currentTarget as Element | null)?.releasePointerCapture?.(event.pointerId),
})
const visible = useDiagramVisibleEntities(diagram, { overscan: 80, pointer, interactionPreviewMode })
const corePointerProps = pointer.getSvgPointerProps()
const canvasGestures = useDiagramCanvasGestures(stageRef, viewport, () => pointer.cancel())
const pointerProps = {
  onPointerdown: (event: PointerEvent) => { if (!canvasGestures.pointerDown(event)) handleStagePointerDown(event) },
  onPointermove: (event: PointerEvent) => { if (!canvasGestures.pointerMove(event)) handleStagePointerMove(event) },
  onPointerup: (event: PointerEvent) => { if (!canvasGestures.pointerUp(event)) handleStagePointerUp(event) },
  onPointercancel: (event: PointerEvent) => { if (!canvasGestures.pointerCancel(event)) handleStagePointerCancel() },
  onLostpointercapture: (event: PointerEvent) => { if (!canvasGestures.pointerCancel(event)) handleStagePointerCancel() },
}

onMounted(() => window.addEventListener("keyup", handleStageKeyup))
onBeforeUnmount(() => window.removeEventListener("keyup", handleStageKeyup))

const selectedLabel = computed(() => {
  const id = selection.selection.value.primaryId
  return id ? id.replace(/-/g, " ") : "none"
})
const selectedPort = computed(() => {
  const id = selection.selection.value.primaryId
  return id ? diagram.scene.value.entities.portsById.get(id) ?? null : null
})
const directHandleTarget = computed(() => {
  const ids = selection.selection.value.ids
  if (ids.length !== 1) return null
  const id = ids[0]!
  const shape = diagram.scene.value.entities.shapesById.get(id)
  const node = diagram.scene.value.entities.nodesById.get(id)
  if (shape && shape.shape === "rect" && shape.width > 0 && shape.height > 0) return { id, kind: "shape" as const, x: shape.x, y: shape.y, width: shape.width, height: shape.height, cornerRadius: shape.cornerRadius ?? 0 }
  if (node && node.width > 0 && node.height > 0) return { id, kind: "node" as const, x: node.x, y: node.y, width: node.width, height: node.height, cornerRadius: 0 }
  return null
})
const transformOriginPoint = computed(() => {
  const target = directHandleTarget.value
  if (!target) return null
  return directHandleDrag.value?.kind === "origin" && directHandleDrag.value.id === target.id
    ? directHandleDrag.value.point
    : diagram.engine.resolveWorldTransformOrigin(target.id)
})
const cornerRadiusPreview = computed(() => directHandleDrag.value?.kind === "corner-radius" ? directHandleDrag.value.radius : null)
const cornerRadiusHandlePoint = computed(() => {
  const target = directHandleTarget.value
  if (!target || target.kind !== "shape") return null
  const radius = cornerRadiusPreview.value ?? target.cornerRadius
  return diagram.engine.localToWorld(target.id, { x: radius, y: radius })
})
const revision = computed(() => diagram.scene.value.revision)
const visibleCount = computed(() => visible.projection.value.ids.length)
const tool = computed(() => pointer.state.value.tool)
const previewDelta = computed(() => pointer.state.value.previewDelta)
const snapGuides = computed(() => pointer.state.value.snapGuides)
const displayViewport = computed(() => {
  const current = viewport.viewport.value
  const delta = pointer.state.value.tool === "pan" ? previewDelta.value : null
  if (!delta) {
    return current
  }
  return { ...current, x: current.x - delta.x, y: current.y - delta.y }
})
const viewBox = computed(() => {
  const current = displayViewport.value
  return `${current.x} ${current.y} ${Math.max(1, current.width)} ${Math.max(1, current.height)}`
})
const zoomPercent = computed(() => `${Math.round(viewport.viewport.value.zoom * 100)}%`)
const minimapViewBox = computed(() => `${WORLD_BOUNDS.x} ${WORLD_BOUNDS.y} ${WORLD_BOUNDS.width} ${WORLD_BOUNDS.height}`)
const minimapViewport = computed(() => ({
  x: displayViewport.value.x,
  y: displayViewport.value.y,
  width: displayViewport.value.width,
  height: displayViewport.value.height,
}))
const marqueeRect = computed(() => (pointer.state.value.tool === "marquee" ? pointer.state.value.marquee : null))
const connectorGhost = computed(() => pointer.state.value.edgeCreationPreview)
const showSelectionOverlays = computed(() => pointer.state.value.tool !== "drag-selection")
const minimapNodes = computed(() => {
  const scene = diagram.scene.value
  const stride = Math.max(1, Math.ceil(scene.order.nodeIds.length / 250))
  return scene.order.nodeIds
    .filter((_, index) => index % stride === 0)
    .map((id) => createEntityGeometry(id, scene.entities))
    .filter((geometry): geometry is DiagramGeometry => geometry !== null)
})
const renderEntities = computed(() => {
  const projection = visible.projection.value
  const byId = new Map<string, DiagramRenderEntity>()
  for (const entity of [...projection.edges, ...projection.shapes, ...projection.nodes, ...projection.ports, ...projection.texts, ...projection.tables]) {
    byId.set(entity.id, entity)
  }
  return projection.ids.map((id) => byId.get(id)).filter((entity): entity is DiagramRenderEntity => entity !== undefined)
})
const geometryPreview = computed(() => {
  if (trimStrokeActive.value) return []
  const point = operationPointer.value
  const ids = selection.selection.value.ids
  if (geometryMode.value === "arc" && arcPoints.value.length === 2 && point) {
    const result = createCircularArc(arcPoints.value[0]!, point, arcPoints.value[1]!)
    return result.ok ? [result.value] : []
  }
  if (geometryMode.value === "trim-line" && point && ids.length >= 2) {
    const target = diagram.scene.value.entities.shapesById.get(ids[0]!)
    const cutter = diagram.scene.value.entities.shapesById.get(ids[1]!)
    if (!target || !cutter || target.shape !== "line" || cutter.shape !== "line" || target.rotation || cutter.rotation) return []
    const targetPath = shapeLinePoints(target), cutterPath = shapeLinePoints(cutter)
    if (distanceToPath(point, targetPath) > 8 / viewport.viewport.value.zoom || distanceToPath(point, cutterPath) > 8 / viewport.viewport.value.zoom) return []
    const result = trimLineByCrossing(targetPath, cutterPath, point)
    if (!result.ok) return []
    const source = shapeLinePoints(target)
    const removed = Math.hypot(result.value[0]!.x - source[0]!.x, result.value[0]!.y - source[0]!.y) < 1e-7
      ? [result.value[1]!, source[1]!]
      : [source[0]!, result.value[0]!]
    return [{ segments: [{ kind: "line" as const, start: removed[0]!, end: removed[1]! }], closed: false }]
  }
  if (geometryMode.value === "trim-circle" || geometryMode.value === "subtract") {
    const base = diagram.scene.value.entities.shapesById.get(ids[0]!)
    const cutter = diagram.scene.value.entities.shapesById.get(ids[1]!)
    if (!base || !cutter || base.shape !== "ellipse" || base.width !== base.height || base.rotation || cutter.shape !== "rect" || cutter.rotation) return []
    const circle = { x: base.x + base.width / 2, y: base.y + base.height / 2 }
    const result = geometryMode.value === "trim-circle"
      ? trimCircleOutsideRect(circle, base.width / 2, cutter)
      : subtractRectFromCircle(circle, base.width / 2, cutter)
    return result.ok ? result.value : []
  }
  if (geometryMode.value === "join" && ids.length === 2 && joinShoulders.value.length === 2) {
    const first = diagram.scene.value.entities.shapesById.get(ids[0]!)
    const second = diagram.scene.value.entities.shapesById.get(ids[1]!)
    if (!first || !second) return []
    const result = trimAndJoinLines(shapeLinePoints(first), shapeLinePoints(second), joinShoulders.value[0]!, joinShoulders.value[1]!)
    return result.ok ? [result.value] : []
  }
  return []
})
const trimStrokeResult = computed<DiagramSweepTrimResult | null>(() => {
  if (!trimStrokeActive.value || trimStroke.value.length < 2) return null
  const scene = diagram.scene.value
  const targetIds = trimStrokeTargetIds.filter((id) => scene.entities.shapesById.has(id))
  if (!targetIds.length) return null
  return trimSelectionByStroke(scene, {
    targetIds,
    boundaryIds: targetIds,
    stroke: trimStroke.value,
    tolerance: 0.75 / Math.max(viewport.viewport.value.zoom, 0.05),
    extent: "crossing-side-to-endpoint",
  })
})
const trimStrokePreview = computed(() => trimStrokeResult.value?.targets.flatMap((target) => target.removed ?? []) ?? [])

function shapeLinePoints(shape: DiagramShape): DiagramPoint[] {
  if (shape.points?.length) return shape.points.map((point) => ({ x: shape.x + point.x, y: shape.y + point.y }))
  return [{ x: shape.x, y: shape.y }, { x: shape.x + shape.width, y: shape.y + shape.height }]
}

function startGeometryMode(mode: typeof geometryMode.value): void {
  clearTrimStroke()
  geometryMode.value = mode
  arcPoints.value = []
  joinShoulders.value = []
  operationPointer.value = null
  geometryMessage.value = mode === "subtract" ? "Select base circle first, cutter rectangle second." : mode === "trim-circle" ? "Select circle first and trim boundary second." : ""
}

function handleStagePointerDown(event: PointerEvent): void {
  if (pointer.state.value.tool === "connect-edge" && !pointer.state.value.edgeCreationPreview) {
    pointer.beginEdgePathCreation(`connector-${nextGeometryId++}`, event, { strategy: "simple" })
    return
  }
  if (pointer.state.value.tool === "draw-bezier") {
    if (!pointer.state.value.bezierCreationPreview) pointer.beginBezierCreation(`bezier-${nextGeometryId++}`, event)
    else corePointerProps.onPointerdown(event)
    return
  }
  if (!geometryMode.value) { corePointerProps.onPointerdown(event); return }
  event.preventDefault()
  if (geometryMode.value === "trim-line" && (event.metaKey || event.ctrlKey)) {
    const targetIds = selection.selection.value.ids.filter((id) => diagram.scene.value.entities.shapesById.has(id))
    if (targetIds.length < 2) { geometryMessage.value = "Select at least two intersecting shapes before drawing a trim stroke."; return }
    trimStrokeTargetIds = targetIds
    trimStrokeDocumentRevision = diagram.engine.getDocumentRevision()
    trimStrokePointerId = event.pointerId
    trimStroke.value = [toWorldPoint(event)]
    trimStrokeActive.value = true
    geometryMessage.value = "Release Command/Ctrl to apply the red highlighted fragments."
    ;(event.currentTarget as Element).setPointerCapture?.(event.pointerId)
    return
  }
  const point = snappedGeometryPoint(toWorldPoint(event))
  operationPointer.value = point
  if (geometryMode.value === "arc") {
    if (arcPoints.value.length < 2) arcPoints.value = [...arcPoints.value, point]
    else { operationPointer.value = point; confirmGeometryOperation() }
  } else if (geometryMode.value === "trim-line") {
    confirmGeometryOperation()
  } else if (geometryMode.value === "join") {
    if (joinShoulders.value.length < 2) {
      const id = selection.selection.value.ids[joinShoulders.value.length]
      const shape = id ? diagram.scene.value.entities.shapesById.get(id) : null
      if (shape?.shape === "line" && distanceToPath(point, shapeLinePoints(shape)) <= 8 / viewport.viewport.value.zoom) joinShoulders.value = [...joinShoulders.value, point]
      else geometryMessage.value = "Click directly on a line shoulder."
    }
  }
}

function handleStagePointerMove(event: PointerEvent): void {
  const directDrag = directHandleDrag.value
  if (directDrag) {
    if (event.pointerId !== directDrag.pointerId) return
    updateDirectHandle(toWorldPoint(event))
    return
  }
  if (trimStrokeActive.value) {
    if (event.pointerId !== trimStrokePointerId) return
    const point = toWorldPoint(event)
    const points = trimStroke.value
    const last = points[points.length - 1]
    if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 2 / viewport.viewport.value.zoom) trimStroke.value = [...points, point]
    return
  }
  if (!geometryMode.value) { corePointerProps.onPointermove(event); return }
  operationPointer.value = snappedGeometryPoint(toWorldPoint(event))
}

function snappedGeometryPoint(point: DiagramPoint): DiagramPoint {
  return diagram.engine.snapPoint(point, { tolerancePx: 8, gridSize: 24, snapToPorts: true, kinds: ["grid", "port", "endpoint", "midpoint", "intersection", "nearest"] }).point
}

function distanceToPath(point: DiagramPoint, path: ReadonlyArray<DiagramPoint>): number {
  let best = Number.POSITIVE_INFINITY
  for (let index = 1; index < path.length; index += 1) {
    const start = path[index - 1]!, end = path[index]!, dx = end.x - start.x, dy = end.y - start.y
    const length = dx * dx + dy * dy
    const t = length ? Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / length)) : 0
    best = Math.min(best, Math.hypot(point.x - start.x - t * dx, point.y - start.y - t * dy))
  }
  return best
}

function handleStagePointerUp(event: PointerEvent): void {
  const directDrag = directHandleDrag.value
  if (directDrag && event.pointerId === directDrag.pointerId) {
    updateDirectHandle(toWorldPoint(event))
    const completed = directHandleDrag.value
    directHandleDrag.value = null
    if (completed?.kind === "origin") {
      const target = directHandleTarget.value
      const local = diagram.engine.worldToLocal(completed.id, completed.point)
      if (target && local) diagram.dispatch({ type: "setTransformOrigin", id: completed.id, transformOrigin: { mode: "relative", x: local.x / target.width, y: local.y / target.height }, preserveWorldGeometry: true })
    } else if (completed?.kind === "corner-radius") {
      diagram.dispatch({ type: "updateShape", id: completed.id, cornerRadius: completed.radius })
    }
  } else if (trimStrokeActive.value && event.pointerId === trimStrokePointerId) {
    appendTrimStrokePoint(toWorldPoint(event))
    applyTrimStroke()
  } else if (!geometryMode.value) corePointerProps.onPointerup(event)
}

function handleStagePointerCancel(): void {
  if (directHandleDrag.value) directHandleDrag.value = null
  else if (trimStrokeActive.value) { clearTrimStroke(); geometryMessage.value = "Trim stroke cancelled." }
  else if (geometryMode.value) { startGeometryMode(null); geometryMessage.value = "Operation cancelled." }
  else corePointerProps.onPointercancel()
}

function appendTrimStrokePoint(point: DiagramPoint): void {
  const points = trimStroke.value
  const last = points[points.length - 1]
  if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 0.5 / viewport.viewport.value.zoom) trimStroke.value = [...points, point]
}

function clearTrimStroke(): void {
  trimStrokeActive.value = false
  trimStroke.value = []
  trimStrokePointerId = null
  trimStrokeDocumentRevision = null
  trimStrokeTargetIds = []
}

function applyTrimStroke(): void {
  const result = trimStrokeResult.value
  const expectedDocumentRevision = trimStrokeDocumentRevision
  if (!result || expectedDocumentRevision === null || !result.updates.length) {
    const message = result?.findings[0]?.message ?? "The stroke did not produce any removable fragments."
    clearTrimStroke()
    geometryMessage.value = message
    return
  }
  const committed = diagram.engine.dispatchBatch(result.updates, { expectedDocumentRevision })
  clearTrimStroke()
  if (!committed.ok) { geometryMessage.value = "Trim was rejected because the document changed during the gesture."; return }
  startGeometryMode(null)
}

function handleStageKeyup(event: KeyboardEvent): void {
  if (trimStrokeActive.value && (event.key === "Meta" || event.key === "Control")) {
    event.preventDefault()
    applyTrimStroke()
  }
}

function confirmGeometryOperation(): void {
  const mode = geometryMode.value
  const ids = selection.selection.value.ids
  const shapes = diagram.scene.value.entities.shapesById
  if (!mode) return
  if (mode === "arc") {
    const start = arcPoints.value[0], end = arcPoints.value[1], through = operationPointer.value
    if (!start || !end || !through) { geometryMessage.value = "Pick the start, end, then a point on the arc."; return }
    const checked = createCircularArc(start, through, end)
    if (!checked.ok) { geometryMessage.value = checked.message; return }
    const id = `playground-arc-${nextGeometryId++}`
    diagram.dispatch({ type: "createArc", id, start, through, end })
    selection.setSelection([id], id)
    startGeometryMode(null)
    return
  }
  if (mode === "trim-line" && ids.length >= 2 && operationPointer.value) {
    const target = shapes.get(ids[0]!), cutter = shapes.get(ids[1]!)
    if (!target || !cutter || target.shape !== "line" || cutter.shape !== "line" || target.rotation || cutter.rotation || !diagram.engine.canMove([target.id, cutter.id])) { geometryMessage.value = "Select two unlocked, unrotated line shapes."; return }
    const result = trimLineByCrossing(shapeLinePoints(target), shapeLinePoints(cutter), operationPointer.value)
    if (!result.ok) { geometryMessage.value = result.message; return }
    if (!geometryPreview.value.length) { geometryMessage.value = "Move over the fragment to remove within the screen tolerance."; return }
    const points = result.value.map((point) => ({ x: point.x - target.x, y: point.y - target.y }))
    diagram.dispatch({ type: "updateShapePath", id: target.id, points })
    startGeometryMode(null)
    return
  }
  if ((mode === "trim-circle" || mode === "subtract") && ids.length >= 2) {
    const base = shapes.get(ids[0]!), cutter = shapes.get(ids[1]!)
    if (!base || !cutter || !diagram.engine.canMove([base.id, cutter.id])) { geometryMessage.value = "Select two unlocked shapes in the shown order."; return }
    if (base.shape !== "ellipse" || base.width !== base.height || base.rotation || cutter.shape !== "rect" || cutter.rotation) { geometryMessage.value = "This operation supports an unrotated circle and rectangle."; return }
    const circle = { x: base.x + base.width / 2, y: base.y + base.height / 2 }
    const result = mode === "trim-circle" ? trimCircleOutsideRect(circle, base.width / 2, cutter) : subtractRectFromCircle(circle, base.width / 2, cutter)
    if (!result.ok) { geometryMessage.value = result.message; return }
    if (mode === "trim-circle") {
      if (!result.value.length) diagram.dispatch({ type: "deleteEntities", ids: [base.id] })
      else if (result.value.length === 1 && result.value[0]?.segments[0]?.kind === "arc" && Math.abs(Math.abs(result.value[0].segments[0].sweepAngle) - Math.PI * 2) < 1e-8) {
        geometryMessage.value = "The circle and trim boundary do not intersect."; return
      } else diagram.dispatch({ type: "updateShapePath", id: base.id, pathContours: result.value })
    } else if (!result.value.length) {
      diagram.dispatch({ type: "deleteEntities", ids: [base.id, cutter.id] })
    } else {
      const noOverlap = result.value.length === 1 && result.value[0]?.segments.length === 1 && result.value[0]?.segments[0]?.kind === "arc" && Math.abs(Math.abs(result.value[0].segments[0].sweepAngle) - Math.PI * 2) < 1e-8
      if (noOverlap) { geometryMessage.value = "The shapes do not overlap."; return }
      const batch = diagram.engine.dispatchBatch([{ type: "updateShapePath", id: base.id, pathContours: result.value }, { type: "deleteEntities", ids: [cutter.id] }], { expectedRevision: diagram.engine.getDocumentRevision() })
      if (!batch.ok) { geometryMessage.value = "Subtract was rejected; the scene was not changed."; return }
    }
    startGeometryMode(null)
    return
  }
  if (mode === "join" && ids.length === 2 && joinShoulders.value.length === 2) {
    const first = shapes.get(ids[0]!), second = shapes.get(ids[1]!)
    if (!first || !second || first.shape !== "line" || second.shape !== "line" || first.rotation || second.rotation || !diagram.engine.canMove([first.id, second.id])) { geometryMessage.value = "Select two unlocked, unrotated line shapes."; return }
    const joined = trimAndJoinLines(shapeLinePoints(first), shapeLinePoints(second), joinShoulders.value[0]!, joinShoulders.value[1]!)
    if (!joined.ok) { geometryMessage.value = joined.message; return }
    const id = `playground-join-${nextGeometryId++}`
    const batch = diagram.engine.dispatchBatch([{ type: "deleteEntities", ids: [first.id, second.id] }, { type: "createPath", path: { id, kind: "path", contours: [joined.value], metadata: first.metadata } }], { expectedRevision: diagram.engine.getDocumentRevision() })
    if (!batch.ok) { geometryMessage.value = "Join was rejected; the scene was not changed."; return }
    selection.setSelection([id], id)
    startGeometryMode(null)
  }
}

function pathData(contours: ReadonlyArray<DiagramPathContour>): string { return contours.map(pathContourSvg).join(" ") }

function shapePreviewContours(entity: DiagramRenderEntity): ReadonlyArray<DiagramPathContour> {
  return entity.geometry.pathContours ?? []
}

function addSampleShape(shape: "circle" | "rect" | "lines"): void {
  const id = `playground-${shape}-${nextGeometryId++}`
  const x = viewport.viewport.value.x + 180, y = viewport.viewport.value.y + 120
  if (shape === "circle") diagram.dispatch({ type: "createShape", shape: { id, kind: "shape", shape: "ellipse", x, y, width: 120, height: 120 } })
  else if (shape === "rect") diagram.dispatch({ type: "createShape", shape: { id, kind: "shape", shape: "rect", x: x + 70, y: y + 20, width: 100, height: 80 } })
  else {
    const first = `${id}-a`, second = `${id}-b`
    diagram.engine.dispatchBatch([
      { type: "createShape", shape: { id: first, kind: "shape", shape: "line", x, y: y + 30, width: 130, height: 100 } },
      { type: "createShape", shape: { id: second, kind: "shape", shape: "line", x: x + 65, y, width: 0, height: 160 } },
    ])
    selection.setSelection([first, second], second)
    return
  }
  selection.setSelection([id], id)
}

function toWorldPoint(event: PointerEvent): DiagramPoint {
  const rect = stageRef.value?.getBoundingClientRect()
  const current = viewport.viewport.value
  if (!rect) {
    return { x: event.clientX + current.x, y: event.clientY + current.y }
  }
  return {
    x: current.x + (event.clientX - rect.left) / current.zoom,
    y: current.y + (event.clientY - rect.top) / current.zoom,
  }
}

function beginDirectHandle(kind: DirectHandleDrag["kind"], id: string, event: PointerEvent): void {
  const target = directHandleTarget.value
  if (!target || target.id !== id || geometryMode.value || pointer.state.value.tool !== "select") return
  event.preventDefault()
  const point = toWorldPoint(event)
  directHandleDrag.value = kind === "origin"
    ? { kind, id, pointerId: event.pointerId, point }
    : { kind, id, pointerId: event.pointerId, radius: target.cornerRadius }
  ;(event.currentTarget as Element).setPointerCapture?.(event.pointerId)
}

function updateDirectHandle(point: DiagramPoint): void {
  const drag = directHandleDrag.value
  if (!drag) return
  if (drag.kind === "origin") {
    directHandleDrag.value = { ...drag, point }
    return
  }
  const target = directHandleTarget.value
  const local = diagram.engine.worldToLocal(drag.id, point)
  if (!target || !local) return
  const radius = Math.max(0, Math.min(Math.min(target.width, target.height) / 2, local.x, local.y))
  directHandleDrag.value = { ...drag, radius }
}

function resizePreviewFor(id: string) {
  return pointer.state.value.resizePreviewEntries.find((preview) => preview.id === id) ?? null
}

function rectPreviewProps(entity: DiagramRenderEntity): Readonly<Record<string, string | number | boolean | undefined>> {
  const props = { ...getSvgEntityProps(entity) }
  const preview = interactionPreviewMode.value === "live" ? resizePreviewFor(entity.id) : null
  return preview ? { ...props, ...preview } : props
}

function beginResizeHandle(handleId: string, ownerId: string, event: PointerEvent): void {
  const handle = visible.projection.value.activeHandles.find((candidate) => candidate.id === handleId)
  if (!handle) return
  const pointerEvent = { id: event.pointerId, point: toWorldPoint(event), shiftKey: event.shiftKey }
  const started = beginDiagramHandleInteraction(pointer.interaction, handle, pointerEvent)
  if (started) {
    ;(event.currentTarget as Element).setPointerCapture?.(event.pointerId)
  }
}

function entityTransform(entity: DiagramRenderEntity): string | undefined {
  const transform = getSvgEntityProps(entity).transform
  return typeof transform === "string" ? transform : undefined
}

function entityRotation(id: string): number {
  const scene = diagram.scene.value.entities
  return scene.nodesById.get(id)?.rotation ?? scene.shapesById.get(id)?.rotation ?? scene.textsById.get(id)?.rotation ?? 0
}

function portPreviewProps(entity: DiagramRenderEntity): Readonly<Record<string, string | number | boolean | undefined>> {
  const geometry = interactionPreviewMode.value === "live" ? pointer.interaction.getPreviewGeometry(entity.id) : null
  return getSvgEntityProps(geometry ? { ...entity, geometry } : entity)
}

function edgePreviewProps(entity: DiagramRenderEntity): Readonly<Record<string, string | number | boolean | undefined>> {
  const geometry = interactionPreviewMode.value === "live" ? pointer.interaction.getPreviewGeometry(entity.id) : null
  return getSvgEntityProps(geometry ? { ...entity, geometry } : entity)
}

function interactionPreviewProps(entity: DiagramRenderEntity): Readonly<Record<string, string | number | boolean | undefined>> {
  const { "data-diagram-id": _id, "data-diagram-kind": _kind, "data-selected": _selected, ...props } = getSvgEntityProps(entity)
  void _id
  void _kind
  void _selected
  return { ...props, "data-interaction-preview": interactionPreviewMode.value, "data-drag-preview": interactionPreviewMode.value, "pointer-events": "none", "aria-hidden": true }
}

function isEllipse(entity: DiagramRenderEntity): boolean {
  return diagram.scene.value.entities.shapesById.get(entity.id)?.shape === "ellipse"
}

function previewPoints(entity: DiagramRenderEntity): string {
  return (entity.geometry.path ?? []).map((point) => `${point.x},${point.y}`).join(" ")
}

function isClosedPreviewPath(entity: DiagramRenderEntity): boolean {
  return Boolean(entity.geometry.pathContours?.some((contour) => contour.closed))
}

function previewBounds(entity: DiagramRenderEntity) {
  return entity.geometry.unrotatedBounds ?? entity.geometry.bounds
}

function focusEntity(id: string): void {
  selection.setSelection([id], id)
}

function selectDragPreviewFixture(fixture: "simple" | "connected" | "nested" | "multi" | "path"): void {
  const selectionByFixture = {
    simple: ["preview-simple"],
    connected: ["preview-connected-a"],
    nested: ["preview-nested-outer"],
    multi: ["preview-multi-a", "preview-multi-b"],
    path: ["preview-path"],
  } as const
  selection.setSelection([...selectionByFixture[fixture]], selectionByFixture[fixture][0]!)
}

function resetDragPreviewFixture(): void {
  const original: Record<string, DiagramPoint> = {
    "preview-simple": { x: 500, y: 95 },
    "preview-connected-a": { x: 500, y: 250 },
    "preview-connected-b": { x: 700, y: 335 },
    "preview-nested-a": { x: 500, y: 435 },
    "preview-nested-b": { x: 600, y: 435 },
    "preview-nested-c": { x: 700, y: 435 },
    "preview-multi-a": { x: 500, y: 525 },
    "preview-multi-b": { x: 590, y: 535 },
  }
  const commands = Object.entries(original).flatMap(([id, point]) => {
    const geometry = diagram.engine.getGeometrySnapshot(id)
    if (!geometry) return []
    const dx = point.x - geometry.bounds.x
    const dy = point.y - geometry.bounds.y
    return dx || dy ? [{ type: "moveEntities" as const, ids: [id], delta: { x: dx, y: dy } }] : []
  })
  if (commands.length) diagram.engine.dispatchBatch(commands)
  selection.setSelection(["preview-simple"], "preview-simple")
}

function resetSelectedConnectorRoute(): void {
  const id = selection.selection.value.primaryId
  if (!id || !diagram.scene.value.entities.edgesById.has(id)) return
  diagram.dispatch({ type: "updateEdgeRouting", id, routing: { mode: "auto", strategy: "simple", terminalLead: 0 } })
}

function nudgeSelected(delta: DiagramPoint): void {
  const ids = selection.selection.value.ids
  if (!ids.length) {
    return
  }
  diagram.dispatch({ type: "moveEntities", ids, delta })
}

function deleteSelected(): void {
  if (!selection.selection.value.ids.length) {
    return
  }
  diagram.dispatch({ type: "deleteSelection" })
}

function duplicateSelected(): void {
  diagram.engine.duplicateSelection({ x: 36, y: 36 })
}

function copySelection(): void {
  clipboard.value = diagram.engine.exportSelection()
}

function pasteClipboard(): void {
  if (!clipboard.value) {
    return
  }
  diagram.engine.importClipboard(clipboard.value, { x: 48, y: 48 })
}

function bringSelectedForward(): void {
  diagram.dispatch({ type: "bringToFront", ids: selection.selection.value.ids })
}

function sendSelectedBackward(): void {
  diagram.dispatch({ type: "sendToBack", ids: selection.selection.value.ids })
}

function rotateSelected(delta: number): void {
  const entries = selection.selection.value.ids.map((id) => {
    const current = entityRotation(id)
    const exists = diagram.scene.value.entities.nodesById.has(id) || diagram.scene.value.entities.shapesById.has(id) || diagram.scene.value.entities.textsById.has(id)
    const normalized = ((current % 360) + 360) % 360
    const rotation = delta > 0 ? (Math.floor(normalized / 90) + 1) * 90 : (Math.ceil(normalized / 90) - 1) * 90
    return exists ? { id, rotation } : null
  }).filter((entry): entry is { id: string; rotation: number } => entry !== null)
  if (entries.length) {
    diagram.dispatch({ type: "rotateEntities", entries })
  }
}

function alignSelected(edge: "left" | "centerX" | "right" | "top" | "centerY" | "bottom"): void {
  diagram.dispatch({ type: "alignEntities", ids: selection.selection.value.ids, edge })
}

function resizeSelected(): void {
  const entries = selection.selection.value.ids.map((id) => {
    const node = diagram.scene.value.entities.nodesById.get(id)
    const shape = diagram.scene.value.entities.shapesById.get(id)
    const text = diagram.scene.value.entities.textsById.get(id)
    const entity = node ?? shape ?? text
    return entity ? { id, width: (entity.width ?? 80) + 12, height: (entity.height ?? 24) + 8 } : null
  }).filter((entry): entry is { id: string; width: number; height: number } => entry !== null)
  if (entries.length) {
    diagram.dispatch({ type: "resizeEntities", entries })
  }
}

function handleStageKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape" && pointer.state.value.active) {
    event.preventDefault()
    pointer.cancel()
    return
  }
  if (pointer.state.value.tool === "connect-edge" && event.key === "Escape") {
    event.preventDefault(); pointer.cancel(); return
  }
  if (pointer.state.value.tool === "connect-edge" && event.key === "Enter") {
    event.preventDefault(); pointer.finishEdgePathCreation(); return
  }
  if (pointer.state.value.tool === "draw-bezier" && event.key === "Escape") {
    event.preventDefault(); pointer.cancel(); return
  }
  if (pointer.state.value.tool === "draw-bezier" && event.key === "Enter") {
    event.preventDefault(); pointer.finishBezierCreation(); return
  }
  if (geometryMode.value && event.key === "Escape") {
    event.preventDefault(); startGeometryMode(null); geometryMessage.value = "Operation cancelled."; return
  }
  if (geometryMode.value && event.key === "Enter") {
    event.preventDefault(); confirmGeometryOperation(); return
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
    event.preventDefault()
    diagram.engine.dispatchKeyboardCommand(event.shiftKey ? "redo" : "undo")
    return
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c") {
    event.preventDefault()
    copySelection()
    return
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "v") {
    event.preventDefault()
    pasteClipboard()
    return
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "d") {
    event.preventDefault()
    duplicateSelected()
    return
  }
  const commandByKey = {
    ArrowLeft: "nudge-left",
    ArrowRight: "nudge-right",
    ArrowUp: "nudge-up",
    ArrowDown: "nudge-down",
    Delete: "delete",
    Backspace: "delete",
    Escape: "escape",
  } as const
  const command = commandByKey[event.key as keyof typeof commandByKey]
  if (!command) {
    return
  }
  event.preventDefault()
  diagram.engine.dispatchKeyboardCommand(command, { shiftKey: event.shiftKey, step: 12, largeStep: 48 })
}

function snapSelectedToGrid(): void {
  const id = selection.selection.value.primaryId
  if (!id) {
    return
  }
  const entity = visible.projection.value.nodes.find((item) => item.id === id)
  if (!entity) {
    return
  }
  const snap = diagram.engine.snapPoint({ x: entity.geometry.bounds.x, y: entity.geometry.bounds.y }, { gridSize: 24 })
  diagram.dispatch({
    type: "moveEntities",
    ids: selection.selection.value.ids,
    delta: { x: snap.point.x - entity.geometry.bounds.x, y: snap.point.y - entity.geometry.bounds.y },
  })
}

function panViewport(delta: DiagramPoint): void {
  const current = viewport.viewport.value
  viewport.setViewport({ x: current.x + delta.x, y: current.y + delta.y })
}

function zoomViewport(multiplier: number, anchor?: DiagramPoint): void {
  const current = viewport.viewport.value
  const nextZoom = clamp(current.zoom * multiplier, MIN_ZOOM, MAX_ZOOM)
  if (nextZoom === current.zoom) {
    return
  }
  const anchorPoint = anchor ?? { x: current.x + current.width / 2, y: current.y + current.height / 2 }
  const nextWidth = current.width * (current.zoom / nextZoom)
  const nextHeight = current.height * (current.zoom / nextZoom)
  const anchorRatioX = (anchorPoint.x - current.x) / current.width
  const anchorRatioY = (anchorPoint.y - current.y) / current.height
  viewport.setViewport({
    x: anchorPoint.x - nextWidth * anchorRatioX,
    y: anchorPoint.y - nextHeight * anchorRatioY,
    width: nextWidth,
    height: nextHeight,
    zoom: nextZoom,
  })
}

function centerViewport(point: DiagramPoint): void {
  const current = viewport.viewport.value
  viewport.setViewport({ x: point.x - current.width / 2, y: point.y - current.height / 2 })
}

function handleMinimapPointer(event: PointerEvent): void {
  const rect = (event.currentTarget as SVGSVGElement).getBoundingClientRect()
  const x = WORLD_BOUNDS.x + ((event.clientX - rect.left) / rect.width) * WORLD_BOUNDS.width
  const y = WORLD_BOUNDS.y + ((event.clientY - rect.top) / rect.height) * WORLD_BOUNDS.height
  centerViewport({ x, y })
}

function resetViewport(): void {
  const current = viewport.viewport.value
  viewport.setViewport({ x: 0, y: 0, width: current.width * current.zoom, height: current.height * current.zoom, zoom: 1 })
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
</script>

<template>
  <section class="diagram-page">
    <aside class="diagram-sidebar" aria-label="Diagram controls">
      <header>
        <p class="diagram-eyebrow">@affino/diagram-vue</p>
        <h1>Switchgear diagram workspace</h1>
      </header>

      <TextOrientationPoliciesDemo />
      <TransformOriginDemo />

      <div class="diagram-toolbar" role="toolbar" aria-label="Diagram tools">
        <RouterLink class="wide" to="/diagram/table">Table constructor</RouterLink>
        <RouterLink class="wide" to="/diagram/connectors">Ports + Connector Workbench</RouterLink>
        <RouterLink class="wide" to="/diagram/grid">Grid movement + step</RouterLink>
        <RouterLink class="wide" to="/diagram/canvas">Free editing canvas</RouterLink>
        <button :class="{ active: tool === 'select' }" type="button" @click="pointer.setTool('select')">Select</button>
        <button :class="{ active: tool === 'pan' }" type="button" @click="pointer.setTool('pan')">Pan</button>
        <button :class="{ active: tool === 'connect-edge' }" type="button" @click="pointer.setTool('connect-edge')">Connector</button>
        <button v-if="tool === 'connect-edge' && connectorGhost" type="button" @click="pointer.finishEdgePathCreation()">Finish route</button>
        <button v-if="tool === 'connect-edge' && connectorGhost" type="button" @click="pointer.cancel()">Cancel route</button>
        <button :class="{ active: tool === 'draw-bezier' }" type="button" @click="pointer.setTool('draw-bezier')">Pen</button>
        <button type="button" @click="diagram.dispatch({ type: 'undo' })">Undo</button>
        <button type="button" @click="diagram.dispatch({ type: 'redo' })">Redo</button>
        <label class="wide diagram-preview-mode">Interaction preview
          <select v-model="interactionPreviewMode" aria-label="Interaction preview mode" data-testid="drag-preview-mode">
            <option value="live">Live</option>
            <option value="ghost">Ghost</option>
            <option value="outline">Outline</option>
          </select>
        </label>
        <p class="wide geometry-help">Live renders candidate geometry in place. Ghost preserves committed objects and overlays Core candidates. Outline uses actual line, path, and connector geometry with simplified bounds for complex objects.</p>
        <button type="button" data-testid="drag-fixture-simple" @click="selectDragPreviewFixture('simple')">Simple shape fixture</button>
        <button type="button" data-testid="drag-fixture-connected" @click="selectDragPreviewFixture('connected')">Connected object fixture</button>
        <button type="button" data-testid="drag-fixture-nested" @click="selectDragPreviewFixture('nested')">Nested group fixture</button>
        <button type="button" data-testid="drag-fixture-multi" @click="selectDragPreviewFixture('multi')">Multi-selection fixture</button>
        <button type="button" data-testid="drag-fixture-path" @click="selectDragPreviewFixture('path')">Path editing fixture</button>
        <button class="wide" type="button" data-testid="drag-fixture-reset" @click="resetDragPreviewFixture">Reset drag fixtures</button>
        <button type="button" @click="deleteSelected">Delete</button>
        <button type="button" @click="duplicateSelected">Duplicate</button>
        <button type="button" @click="copySelection">Copy</button>
        <button type="button" @click="pasteClipboard">Paste</button>
        <button type="button" @click="addSampleShape('circle')">Add circle</button>
        <button type="button" @click="addSampleShape('rect')">Add rectangle</button>
        <button type="button" @click="addSampleShape('lines')">Add crossing lines</button>
      </div>

      <div class="diagram-viewport-controls" aria-label="Canvas navigation">
        <button type="button" @click="panViewport({ x: -80, y: 0 })">←</button>
        <button type="button" @click="panViewport({ x: 0, y: -60 })">↑</button>
        <button type="button" @click="panViewport({ x: 0, y: 60 })">↓</button>
        <button type="button" @click="panViewport({ x: 80, y: 0 })">→</button>
        <button type="button" @click="zoomViewport(0.85)">−</button>
        <output aria-label="Zoom level">{{ zoomPercent }}</output>
        <button type="button" @click="zoomViewport(1.18)">+</button>
        <button type="button" @click="resetViewport">Fit</button>
      </div>

      <svg class="diagram-minimap" :viewBox="minimapViewBox" aria-label="Canvas minimap" style="height: 9rem" @pointerdown="handleMinimapPointer">
        <rect class="diagram-minimap__bg" :x="WORLD_BOUNDS.x" :y="WORLD_BOUNDS.y" :width="WORLD_BOUNDS.width" :height="WORLD_BOUNDS.height" />
        <rect v-for="node in minimapNodes" :key="node.id" class="diagram-minimap__node" :x="node.bounds.x" :y="node.bounds.y" :width="node.bounds.width" :height="node.bounds.height" />
        <rect class="diagram-minimap__viewport" :x="minimapViewport.x" :y="minimapViewport.y" :width="minimapViewport.width" :height="minimapViewport.height" />
      </svg>

      <div class="diagram-list" aria-label="Entities">
        <button type="button" @click="focusEntity('node-0')">Bay 1</button>
        <button type="button" @click="focusEntity('bus-0')">Bus 1</button>
        <button type="button" @click="focusEntity('edge-0')">Line 1</button>
        <button type="button" @click="focusEntity('label-0')">Label 1</button>
        <button type="button" @click="focusEntity('node-199')">Bay 200</button>
        <button type="button" @click="focusEntity('node-399')">Bay 400</button>
        <button type="button" @click="focusEntity('node-699')">Bay 700</button>
        <button type="button" @click="focusEntity('node-999')">Bay 1000</button>
      </div>

      <div class="diagram-actions" aria-label="Selected entity actions">
        <button type="button" @click="nudgeSelected({ x: -12, y: 0 })">←</button>
        <button type="button" @click="nudgeSelected({ x: 0, y: -12 })">↑</button>
        <button type="button" @click="nudgeSelected({ x: 0, y: 12 })">↓</button>
        <button type="button" @click="nudgeSelected({ x: 12, y: 0 })">→</button>
        <button class="wide" type="button" @click="snapSelectedToGrid">Snap grid</button>
        <button class="wide" type="button" @click="resizeSelected">Resize</button>
        <button class="wide" type="button" @click="resetSelectedConnectorRoute">Reset connector route</button>
        <button class="wide" type="button" @click="rotateSelected(90)">Rotate 90° clockwise</button>
        <button class="wide" type="button" @click="rotateSelected(-90)">Rotate 90° counterclockwise</button>
        <button class="wide" type="button" @click="alignSelected('left')">Align left</button>
        <button class="wide" type="button" @click="alignSelected('top')">Align top</button>
        <button class="wide" type="button" title="Move selected entities to the front of the render order" @click="bringSelectedForward">Bring to front</button>
        <button class="wide" type="button" title="Move selected entities to the back of the render order" @click="sendSelectedBackward">Send to back</button>
        <button class="wide" type="button" @click="diagram.engine.fitSelection()">Fit selection</button>
        <button class="wide" type="button" @click="diagram.engine.fitScene()">Fit scene</button>
        <button class="wide" type="button" @click="resetViewport">Reset view</button>
        <button class="wide" :class="{ active: geometryMode === 'arc' }" type="button" @click="startGeometryMode('arc')">Arc (3 points)</button>
        <button class="wide" :class="{ active: geometryMode === 'trim-line' }" type="button" @click="startGeometryMode('trim-line')">Trim line</button>
        <button class="wide" :class="{ active: geometryMode === 'trim-circle' }" type="button" @click="startGeometryMode('trim-circle')">Trim circle by rectangle</button>
        <button class="wide" :class="{ active: geometryMode === 'join' }" type="button" @click="startGeometryMode('join')">Trim &amp; Join</button>
        <button class="wide" :class="{ active: geometryMode === 'subtract' }" type="button" @click="startGeometryMode('subtract')">Subtract rectangle</button>
        <button v-if="geometryMode && geometryMode !== 'arc' && geometryMode !== 'trim-line'" class="wide" type="button" @click="confirmGeometryOperation">Apply {{ geometryMode }}</button>
        <button v-if="geometryMode" class="wide" type="button" @click="startGeometryMode(null)">Cancel geometry tool</button>
        <p v-if="geometryMode" class="wide geometry-help">{{ geometryMode === 'arc' ? 'Click start, click end, move through the arc, then click to create. Esc cancels.' : geometryMode === 'trim-line' ? 'Click a fragment to trim one line. Hold Command/Ctrl and drag a stroke through selected intersections; red fragments are removed when the modifier is released.' : geometryMode === 'join' ? 'Select two crossing lines; click one retained shoulder on each, then Apply.' : geometryMode === 'trim-circle' ? 'Select circle first and rectangle second; Apply keeps open arcs outside it.' : 'Select base circle first and cutter rectangle second; Apply keeps the result.' }} {{ geometryMessage }}</p>
      </div>

      <dl class="diagram-stats">
        <div>
          <dt>Selected</dt>
          <dd>{{ selectedLabel }}</dd>
        </div>
        <div>
          <dt>Visible</dt>
          <dd>{{ visibleCount }}</dd>
        </div>
        <div>
          <dt>Revision</dt>
          <dd>{{ revision }}</dd>
        </div>
        <template v-if="selectedPort">
          <div><dt>Port host</dt><dd>{{ selectedPort.hostId ?? selectedPort.nodeId }}</dd></div>
          <div><dt>Port direction</dt><dd>{{ selectedPort.direction ?? "legacy" }}</dd></div>
          <div><dt>Port anchor</dt><dd>{{ JSON.stringify(selectedPort.anchor ?? { kind: "local", x: selectedPort.x, y: selectedPort.y }) }}</dd></div>
          <div v-if="selectedPort.metadata"><dt>Port metadata</dt><dd>{{ JSON.stringify(selectedPort.metadata) }}</dd></div>
        </template>
      </dl>
    </aside>

    <div class="diagram-shell">
      <div ref="stageRef" class="diagram-stage">
        <svg class="diagram-svg" :viewBox="viewBox" tabindex="0" v-bind="pointerProps" @keydown="handleStageKeydown" @wheel="canvasGestures.wheel">
          <defs>
            <pattern id="diagram-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M 24 0 L 0 0 0 24" class="diagram-grid-line" />
            </pattern>
          </defs>
          <rect class="diagram-grid-fill" :x="displayViewport.x" :y="displayViewport.y" :width="displayViewport.width" :height="displayViewport.height" fill="url(#diagram-grid)" />
          <template v-for="entity in renderEntities" :key="entity.id">
            <path v-if="entity.kind === 'shape' && shapePreviewContours(entity).length" class="diagram-operation-path" :class="{ selected: entity.selected, 'is-filled': shapePreviewContours(entity).some((contour) => contour.closed) }" :d="pathData(shapePreviewContours(entity))" fill-rule="evenodd" />
            <polyline v-else-if="entity.kind === 'shape' && entity.geometry.path" class="diagram-bus diagram-path-line" :points="entity.geometry.path.map((point) => `${point.x},${point.y}`).join(' ')" :transform="entityTransform(entity)" />
            <rect v-else-if="entity.kind === 'shape'" class="diagram-bus" v-bind="rectPreviewProps(entity)" :rx="entity.id === directHandleTarget?.id ? (cornerRadiusPreview ?? diagram.scene.value.entities.shapesById.get(entity.id)?.cornerRadius ?? 0) : (diagram.scene.value.entities.shapesById.get(entity.id)?.cornerRadius ?? 0)" :ry="entity.id === directHandleTarget?.id ? (cornerRadiusPreview ?? diagram.scene.value.entities.shapesById.get(entity.id)?.cornerRadius ?? 0) : (diagram.scene.value.entities.shapesById.get(entity.id)?.cornerRadius ?? 0)" :transform="entityTransform(entity)" />
            <polyline v-else-if="entity.kind === 'edge'" class="diagram-edge" :class="{ selected: entity.selected }" v-bind="edgePreviewProps(entity)" />
            <rect v-else-if="entity.kind === 'node'" class="diagram-node" :class="{ selected: entity.selected }" v-bind="rectPreviewProps(entity)" :transform="entityTransform(entity)" />
            <circle v-else-if="entity.kind === 'port'" class="diagram-port" v-bind="portPreviewProps(entity)" />
            <text v-else-if="entity.kind === 'text'" class="diagram-svg-label" :class="{ selected: entity.selected }" :data-diagram-id="entity.id" data-diagram-kind="text" :data-selected="entity.selected || undefined" :x="entity.geometry.bounds.x" :y="entity.geometry.bounds.y + 14" :transform="entityTransform(entity)">
              {{ diagram.scene.value.entities.textsById.get(entity.id)?.text }}
            </text>
          </template>
          <g v-for="entity in visible.projection.value.interactionPreview" :key="'interaction-preview-' + entity.id" class="diagram-interaction-preview" :class="['diagram-interaction-preview--' + interactionPreviewMode, 'diagram-drag-preview', 'diagram-drag-preview--' + interactionPreviewMode]" aria-hidden="true" pointer-events="none">
            <path v-if="entity.kind === 'shape' && entity.geometry.pathContours?.length" :class="['diagram-interaction-preview-shape', 'diagram-drag-preview-shape', ...(interactionPreviewMode === 'outline' ? ['diagram-interaction-preview-outline', 'diagram-drag-preview-outline'] : [])]" v-bind="interactionPreviewProps(entity)" :d="pathData(entity.geometry.pathContours)" :fill-rule="isClosedPreviewPath(entity) ? 'evenodd' : 'nonzero'" />
            <polyline v-else-if="entity.kind === 'shape' && entity.geometry.path" :class="['diagram-interaction-preview-line', 'diagram-interaction-preview-edge', 'diagram-drag-preview-edge', ...(interactionPreviewMode === 'outline' ? ['diagram-interaction-preview-outline', 'diagram-drag-preview-outline'] : [])]" v-bind="interactionPreviewProps(entity)" :points="previewPoints(entity)" :transform="entityTransform(entity)" />
            <ellipse v-else-if="entity.kind === 'shape' && isEllipse(entity)" :class="interactionPreviewMode === 'outline' ? 'diagram-interaction-preview-outline diagram-drag-preview-outline' : 'diagram-interaction-preview-shape diagram-drag-preview-shape'" v-bind="interactionPreviewProps(entity)" :cx="previewBounds(entity).x + previewBounds(entity).width / 2" :cy="previewBounds(entity).y + previewBounds(entity).height / 2" :rx="previewBounds(entity).width / 2" :ry="previewBounds(entity).height / 2" :transform="entityTransform(entity)" />
            <rect v-else-if="entity.kind === 'shape' || entity.kind === 'node' || entity.kind === 'group' || entity.kind === 'table'" :class="interactionPreviewMode === 'outline' ? 'diagram-interaction-preview-outline diagram-drag-preview-outline' : 'diagram-interaction-preview-shape diagram-drag-preview-shape'" v-bind="interactionPreviewProps(entity)" :x="(entity.geometry.unrotatedBounds ?? entity.geometry.bounds).x" :y="(entity.geometry.unrotatedBounds ?? entity.geometry.bounds).y" :width="(entity.geometry.unrotatedBounds ?? entity.geometry.bounds).width" :height="(entity.geometry.unrotatedBounds ?? entity.geometry.bounds).height" :transform="entityTransform(entity)" />
            <polyline v-else-if="entity.kind === 'edge'" :class="['diagram-interaction-preview-edge', 'diagram-drag-preview-edge', ...(interactionPreviewMode === 'outline' ? ['diagram-interaction-preview-outline', 'diagram-drag-preview-outline'] : [])]" v-bind="interactionPreviewProps(entity)" :points="previewPoints(entity)" />
            <circle v-else-if="entity.kind === 'port' || entity.kind === 'junction'" :class="interactionPreviewMode === 'outline' ? 'diagram-interaction-preview-outline diagram-drag-preview-outline' : 'diagram-interaction-preview-shape diagram-drag-preview-shape'" v-bind="interactionPreviewProps(entity)" />
            <rect v-else-if="entity.kind === 'text' && interactionPreviewMode === 'outline'" class="diagram-interaction-preview-outline diagram-drag-preview-outline" v-bind="interactionPreviewProps(entity)" :x="previewBounds(entity).x" :y="previewBounds(entity).y" :width="previewBounds(entity).width" :height="previewBounds(entity).height" :transform="entityTransform(entity)" />
            <text v-else-if="entity.kind === 'text'" class="diagram-interaction-preview-shape diagram-drag-preview-shape" v-bind="interactionPreviewProps(entity)" :x="entity.geometry.bounds.x" :y="entity.geometry.bounds.y + 14" :transform="entityTransform(entity)">{{ diagram.scene.value.entities.textsById.get(entity.id)?.text }}</text>
          </g>
          <polyline v-if="connectorGhost" class="diagram-connector-ghost" :class="{ 'is-invalid': connectorGhost.diagnostics?.some((diagnostic) => diagnostic.code !== 'terminal-leads-overlap') }" :points="connectorGhost.path.map((point) => `${point.x},${point.y}`).join(' ')" aria-label="Connector route preview" />
          <path v-for="(contour, index) in geometryPreview" :key="`operation-preview-${index}`" class="diagram-operation-preview" :class="{ 'is-filled': geometryMode === 'subtract' }" :d="pathContourSvg(contour)" fill-rule="evenodd" />
          <path v-for="(contour, index) in trimStrokePreview" :key="`trim-stroke-preview-${index}`" class="diagram-operation-preview is-trim-removal" :d="pathContourSvg(contour)" />
          <DiagramBezierOverlay :pointer="pointer" :handles="visible.projection.value.activeHandles" :zoom="viewport.viewport.value.zoom" />
          <line v-for="(guide, index) in snapGuides" :key="`snap-${index}`" class="diagram-snap-guide" :class="`diagram-snap-guide--${guide.kind}`" :data-axis="guide.axis" :x1="guide.start.x" :y1="guide.start.y" :x2="guide.end.x" :y2="guide.end.y" />
          <template v-if="showSelectionOverlays">
            <rect v-for="anchor in visible.projection.value.overlayAnchors" :key="anchor.id" class="diagram-anchor" :x="anchor.rect.x" :y="anchor.rect.y" :width="anchor.rect.width" :height="anchor.rect.height" />
            <circle v-for="handle in visible.projection.value.activeHandles.filter((entry) => !entry.bezierHandle)" :key="handle.id" class="diagram-handle" :cx="handle.point.x" :cy="handle.point.y" r="5" @pointerdown.stop.prevent="beginResizeHandle(handle.id, handle.ownerId, $event)" />
            <g v-if="directHandleTarget && transformOriginPoint" class="diagram-direct-handles">
              <circle class="diagram-origin-handle" data-testid="transform-origin-handle" aria-label="Move transform origin" :cx="transformOriginPoint.x" :cy="transformOriginPoint.y" r="7" @pointerdown.stop="beginDirectHandle('origin', directHandleTarget.id, $event)" />
            </g>
            <circle v-if="cornerRadiusHandlePoint" class="diagram-corner-radius-handle" data-testid="corner-radius-handle" aria-label="Adjust corner radius" :cx="cornerRadiusHandlePoint.x" :cy="cornerRadiusHandlePoint.y" r="6" @pointerdown.stop="beginDirectHandle('corner-radius', directHandleTarget!.id, $event)" />
          </template>
          <rect v-if="marqueeRect" class="diagram-marquee" :x="marqueeRect.x" :y="marqueeRect.y" :width="marqueeRect.width" :height="marqueeRect.height" />
        </svg>

      </div>
    </div>
  </section>
</template>

<style scoped>
.diagram-page {
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: 22rem minmax(0, 1fr);
  gap: 1rem;
  color: #24312f;
}

.diagram-sidebar,
.diagram-shell {
  border: 1px solid rgba(35, 49, 46, 0.14);
  background: rgba(255, 252, 247, 0.86);
  box-shadow: 0 18px 42px rgba(76, 65, 49, 0.08);
}

.diagram-sidebar {
  min-height: 0;
  overflow: auto;
  padding: 1rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
  border-radius: 8px;
}

.diagram-sidebar h1 {
  margin: 0.2rem 0 0;
  font-size: 1.45rem;
  line-height: 1.15;
  letter-spacing: 0;
}

.diagram-eyebrow {
  margin: 0;
  text-transform: uppercase;
  letter-spacing: 0.18em;
  font-size: 0.7rem;
  font-weight: 700;
  color: #5d6e68;
}

.diagram-toolbar,
.diagram-viewport-controls,
.diagram-list,
.diagram-actions,
.diagram-stats {
  display: grid;
  gap: 0.5rem;
}

.diagram-toolbar {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.diagram-preview-mode {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  color: #52645e;
  font-size: 0.84rem;
}

.diagram-actions {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.diagram-actions .wide {
  grid-column: span 2;
}

button {
  min-height: 2.35rem;
  border: 1px solid rgba(35, 49, 46, 0.16);
  border-radius: 6px;
  background: #fffdf9;
  color: #24312f;
  font: inherit;
  font-size: 0.86rem;
  font-weight: 700;
  cursor: pointer;
}

button:hover,
button.active {
  background: #24433d;
  color: #fffaf3;
}

.diagram-viewport-controls {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.diagram-viewport-controls output {
  min-height: 2.35rem;
  display: grid;
  place-items: center;
  border: 1px solid rgba(35, 49, 46, 0.12);
  border-radius: 6px;
  background: rgba(255, 253, 249, 0.68);
  font-size: 0.82rem;
  font-weight: 800;
}

.diagram-minimap {
  display: block;
  width: 100%;
  height: 9rem;
  flex: 0 0 9rem;
  border: 1px solid rgba(35, 49, 46, 0.16);
  border-radius: 8px;
  background: #eef2ed;
  cursor: crosshair;
}

.diagram-minimap__bg {
  fill: #f8f4ed;
}

.diagram-minimap__node {
  fill: #41665d;
  opacity: 0.82;
}

.diagram-minimap__viewport {
  fill: rgba(13, 127, 104, 0.14);
  stroke: #0d7f68;
  stroke-width: 8;
  vector-effect: non-scaling-stroke;
}

.diagram-list button {
  text-align: left;
  padding-inline: 0.8rem;
}

.diagram-stats {
  margin: 0;
  grid-template-columns: 1fr;
}

.diagram-stats div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.8rem;
  border-top: 1px solid rgba(35, 49, 46, 0.12);
  padding-top: 0.65rem;
}

.diagram-stats dt,
.diagram-stats dd {
  margin: 0;
  font-size: 0.84rem;
}

.diagram-stats dt {
  color: #697872;
}

.diagram-stats dd {
  font-weight: 800;
  text-transform: capitalize;
}

.diagram-shell {
  min-width: 0;
  min-height: 0;
  border-radius: 8px;
  overflow: hidden;
}

.diagram-stage {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 30rem;
  overflow: hidden;
  background: #f7f3ec;
}

.diagram-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  touch-action: none;
  user-select: none;
}

.diagram-grid-line {
  fill: none;
  stroke: rgba(36, 67, 61, 0.11);
  stroke-width: 1;
}

.diagram-grid-fill {
  pointer-events: none;
}

.diagram-node {
  fill: #fffefa;
  stroke: #28463f;
  stroke-width: 2;
  rx: 6;
}

.diagram-node.selected {
  fill: #e8f5ef;
  stroke: #0d7f68;
  stroke-width: 3;
}

.diagram-drag-preview {
  pointer-events: none;
}

.diagram-drag-preview--ghost {
  opacity: 0.55;
}

.diagram-drag-preview--ghost .diagram-drag-preview-shape {
  fill: #d4eee4;
  stroke: #087b63;
  stroke-width: 2;
  stroke-dasharray: 7 4;
}

.diagram-drag-preview--ghost .diagram-drag-preview-edge {
  fill: none;
  stroke: #087b63;
  stroke-width: 3;
  stroke-dasharray: 8 5;
}

.diagram-drag-preview--outline .diagram-drag-preview-outline {
  fill: rgba(8, 123, 99, 0.04);
  stroke: #087b63;
  stroke-width: 2;
  stroke-dasharray: 6 4;
  vector-effect: non-scaling-stroke;
}

.diagram-bus {
  fill: #c85d3c;
  stroke: #8d321e;
  stroke-width: 1;
}

.diagram-path-line,
.diagram-operation-path {
  fill: none;
  stroke: #8d321e;
  stroke-width: 3;
  stroke-linejoin: round;
  stroke-linecap: round;
}

.diagram-operation-path.is-filled { fill: #c85d3c; fill-opacity: 0.24; }
.diagram-operation-preview { fill: none; stroke: #147a65; stroke-width: 4; stroke-dasharray: 8 5; pointer-events: none; }
.diagram-operation-preview.is-filled { fill: #147a65; fill-opacity: 0.2; }
.diagram-operation-preview.is-trim-removal { stroke: #dc2626; stroke-width: 6; stroke-dasharray: none; }
.geometry-help { grid-column: 1 / -1; margin: 0; color: #52645e; font-size: 0.8rem; }


.diagram-svg-label {
  fill: #24312f;
  font-size: 14px;
  font-weight: 650;
  pointer-events: none;
  user-select: none;
}

.diagram-svg-label.selected {
  fill: #0d7f68;
}

.diagram-edge {
  fill: none;
  stroke: #31544d;
  stroke-width: 3;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.diagram-connector-ghost {
  fill: none;
  stroke: #10a37f;
  stroke-width: 3;
  stroke-dasharray: 8 5;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

.diagram-connector-ghost.is-invalid {
  stroke: #dc2626;
}

.diagram-edge.selected {
  stroke: #0d7f68;
}

.diagram-port {
  fill: #24433d;
  stroke: #fffaf3;
  stroke-width: 2;
}

.diagram-anchor {
  fill: none;
  stroke: rgba(13, 127, 104, 0.28);
  stroke-dasharray: 5 4;
  pointer-events: none;
}

.diagram-snap-guide {
  stroke: #d06a18;
  stroke-width: 1.5;
  stroke-dasharray: 5 3;
  vector-effect: non-scaling-stroke;
  pointer-events: none;
}

.diagram-snap-guide--equal-spacing {
  stroke: #7a4cb5;
}

.diagram-handle {
  fill: #0d7f68;
  stroke: #fffaf3;
  stroke-width: 2;
  cursor: nwse-resize;
  pointer-events: all;
}

.diagram-origin-handle,
.diagram-corner-radius-handle {
  fill: #e58b2a;
  stroke: #fffaf3;
  stroke-width: 2;
  cursor: move;
  pointer-events: all;
}

.diagram-corner-radius-handle { fill: #7652b5; cursor: nwse-resize; }

.diagram-marquee {
  fill: rgba(13, 127, 104, 0.12);
  stroke: #0d7f68;
  stroke-width: 1.5;
  stroke-dasharray: 7 5;
  pointer-events: none;
}


@media (max-width: 900px) {
  .diagram-page {
    grid-template-columns: minmax(0, 1fr);
  }

  .diagram-sidebar {
    max-height: 18rem;
  }
}
</style>

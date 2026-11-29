import type { DiagramEngine } from "./DiagramEngine.js"
import { classifyRegionPoint, classifyRegionSegment, createPolygonRegion, createRegionFromContours, regionBounds, relateRegions } from "./region.js"
import type { DiagramRegion, DiagramRegionRelation } from "./region.js"
import type { DiagramGeometry, DiagramId, DiagramPoint, DiagramRect } from "./types.js"

export type DiagramRegionGeometryMode = "centerline" | "fill" | "stroke" | "visible" | "bounds"
export type DiagramRegionQueryResult = Readonly<{
  id: DiagramId
  mode: DiagramRegionGeometryMode
  status: "evaluated" | "unsupported" | "indeterminate"
  precision: "linear" | "polygonal" | "conservative-bounds" | "unsupported"
  relation: DiagramRegionRelation | null
  intersects: boolean | null
  boundaryContact: boolean | null
  diagnostics: ReadonlyArray<string>
}>
export type DiagramRegionQueryOptions = Readonly<{ mode?: DiagramRegionGeometryMode; tolerance?: number }>

/** Queries one entity's resolved world geometry without changing document state. */
export function queryDiagramEntityRegionRelationship(engine: DiagramEngine, entityId: DiagramId, region: DiagramRegion, options: DiagramRegionQueryOptions = {}): DiagramRegionQueryResult {
  const mode = options.mode ?? "fill"
  const entity = findEntity(engine, entityId)
  if (entity?.kind === "group") {
    const children = descendantLeaves(engine, entityId)
    if (!children.length) return unsupported(entityId, mode, "Empty groups have no occupied descendants")
    const childResults = children.map((childId) => queryDiagramEntityRegionRelationship(engine, childId, region, options))
    const unsupportedCount = childResults.filter((result) => result.status !== "evaluated").length
    if (unsupportedCount === childResults.length) return unsupported(entityId, mode, "No descendant geometry supports the requested mode")
    if (unsupportedCount) return { id: entityId, mode, status: "indeterminate", precision: "unsupported", relation: null, intersects: null, boundaryContact: null, diagnostics: [`${unsupportedCount} group descendants could not be evaluated`] }
    const relations = childResults.map((result) => result.relation)
    const relation: DiagramRegionRelation = relations.includes("contains") ? "contains"
      : relations.includes("overlapping") || relations.includes("contained") && relations.includes("disjoint") ? "overlapping"
        : relations.every((value) => value === "equal") ? "equal"
          : relations.every((value) => value === "contained" || value === "equal") ? "contained"
            : relations.some((value) => value === "touching") ? "touching" : "disjoint"
    const precision = childResults.some((result) => result.precision === "polygonal") ? "polygonal" : "linear"
    return resultFromRelation(entityId, mode, relation, precision)
  }
  const geometry = engine.getGeometrySnapshot(entityId)
  if (!geometry) return unsupported(entityId, mode, "Entity has no resolved geometry")
  if (mode === "stroke" || mode === "visible") return unsupported(entityId, mode, "Stroke footprints and combined visible geometry are not supported in DG1")
  if (mode === "bounds") {
    const bounds = geometry.bounds
    const regionBox = regionBounds(region)
    if (!region.components.length || !regionBox || !rectanglesOverlap(bounds, regionBox)) {
      return { id: entityId, mode, status: "evaluated", precision: "conservative-bounds", relation: "disjoint", intersects: false, boundaryContact: false, diagnostics: [] }
    }
    return { id: entityId, mode, status: "indeterminate", precision: "conservative-bounds", relation: null, intersects: null, boundaryContact: null, diagnostics: ["Bounds overlap is only a broad-phase candidate; actual geometry was not evaluated"] }
  }
  if (mode === "centerline") return queryCenterline(entityId, geometry, region, options)
  if (geometry.kind === "shape" && entity?.kind === "shape") {
    if (geometry.style?.fill === "none") return resultFromRelation(entityId, mode, "disjoint", "polygonal")
    if (entity.shape === "line") return unsupported(entityId, mode, "Line shapes have no filled area; request centerline mode")
    if (entity.pathContours?.length) {
      try {
        const shapeRegion = createRegionFromContours(geometry.pathContours ?? [], options)
        return resultFromRelation(entityId, mode, relateRegions(shapeRegion, region, options).relation, "polygonal")
      } catch (error) { return unsupported(entityId, mode, error instanceof Error ? error.message : "Shape fill contours are unsupported") }
    }
    if (entity.shape === "rect" && (entity.cornerRadius ?? 0) === 0) {
      const points = geometry.corners ?? [
        { x: geometry.bounds.x, y: geometry.bounds.y }, { x: geometry.bounds.x + geometry.bounds.width, y: geometry.bounds.y },
        { x: geometry.bounds.x + geometry.bounds.width, y: geometry.bounds.y + geometry.bounds.height }, { x: geometry.bounds.x, y: geometry.bounds.y + geometry.bounds.height },
      ]
      return resultFromRelation(entityId, mode, relateRegions(createPolygonRegion(points, options), region, options).relation, "polygonal")
    }
  }
  return unsupported(entityId, mode, `Filled geometry for ${geometry.kind} is not supported`)
}

/** Queries stable scene-order identities using one engine snapshot and cached resolved geometry reads. */
export function queryDiagramEntitiesRegionRelationship(engine: DiagramEngine, region: DiagramRegion, options: DiagramRegionQueryOptions & Readonly<{ entityIds?: ReadonlyArray<DiagramId> }> = {}): ReadonlyArray<DiagramRegionQueryResult> {
  const scene = engine.getScene()
  const ids = options.entityIds ?? [...scene.order.edgeIds, ...scene.order.shapeIds, ...scene.order.nodeIds, ...scene.order.textIds, ...scene.order.groupIds, ...scene.order.tableIds, ...scene.entities.portsById.keys(), ...scene.entities.junctionsById.keys()]
  return ids.map((id) => queryDiagramEntityRegionRelationship(engine, id, region, options))
}

function queryCenterline(id: DiagramId, geometry: DiagramGeometry, region: DiagramRegion, options: DiagramRegionQueryOptions): DiagramRegionQueryResult {
  const paths: DiagramPoint[][] = []
  if (geometry.path?.length) paths.push([...geometry.path])
  for (const contour of geometry.pathContours ?? []) {
    const points: DiagramPoint[] = []
    for (const segment of contour.segments) {
      if (segment.kind !== "line") return unsupported(id, "centerline", "Curve centerline evaluation requires explicit flattening")
      if (!points.length) points.push(segment.start)
      points.push(segment.end)
    }
    if (contour.closed && points.length > 1) paths.push(points)
    else if (points.length > 1) paths.push(points)
  }
  if (geometry.point) paths.push([geometry.point])
  if (!paths.length) return unsupported(id, "centerline", `Centerline geometry for ${geometry.kind} is not exposed by the resolved snapshot`)
  let interior = false, outside = false, boundary = false
  for (const path of paths) {
    if (path.length === 1) { const classification = classifyRegionPoint(region, path[0]!, options); interior ||= classification === "inside"; outside ||= classification === "outside"; boundary ||= classification === "boundary"; continue }
    for (let i = 0; i < path.length - 1; i++) {
      const result = classifyRegionSegment(region, path[i]!, path[i + 1]!, options)
      interior ||= result.relation === "inside" || result.relation === "crossing"
      outside ||= result.relation === "outside" || result.relation === "crossing"
      boundary ||= result.relation === "touching" || result.boundaryIntersections.length > 0
    }
  }
  const relation: DiagramRegionRelation = interior && outside ? "overlapping" : interior ? "contained" : boundary ? "touching" : "disjoint"
  return resultFromRelation(id, "centerline", relation, "linear")
}
function resultFromRelation(id: DiagramId, mode: DiagramRegionGeometryMode, relation: DiagramRegionRelation, precision: "linear" | "polygonal"): DiagramRegionQueryResult {
  return { id, mode, status: "evaluated", precision, relation, intersects: relation !== "disjoint", boundaryContact: relation === "touching", diagnostics: [] }
}
function unsupported(id: DiagramId, mode: DiagramRegionGeometryMode, diagnostic: string): DiagramRegionQueryResult { return { id, mode, status: "unsupported", precision: "unsupported", relation: null, intersects: null, boundaryContact: null, diagnostics: [diagnostic] } }
function rectanglesOverlap(a: DiagramRect, b: DiagramRect): boolean { return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y }
function findEntity(engine: DiagramEngine, id: DiagramId) {
  const entities = engine.getScene().entities
  return entities.shapesById.get(id) ?? entities.nodesById.get(id) ?? entities.edgesById.get(id) ?? entities.textsById.get(id) ?? entities.groupsById.get(id) ?? entities.tablesById.get(id) ?? entities.portsById.get(id) ?? entities.junctionsById.get(id)
}
function descendantLeaves(engine: DiagramEngine, groupId: DiagramId): DiagramId[] {
  const result: DiagramId[] = []
  const visit = (id: DiagramId, seen: Set<DiagramId>) => {
    if (seen.has(id)) return
    seen.add(id)
    const entity = findEntity(engine, id)
    if (entity?.kind !== "group") { if (entity) result.push(id); return }
    for (const childId of engine.getGroupChildren(id)) visit(childId, seen)
  }
  for (const childId of engine.getGroupChildren(groupId)) visit(childId, new Set([groupId]))
  return result
}

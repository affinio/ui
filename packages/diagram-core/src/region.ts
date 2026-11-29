import type { DiagramPathContour, DiagramPoint, DiagramRect } from "./types.js"

/** Polygonal region in document units. Contours are open vertex rings; holes belong to their component. */
export type DiagramRegion = Readonly<{ components: ReadonlyArray<DiagramRegionComponent> }>
export type DiagramRegionComponent = Readonly<{ outer: ReadonlyArray<DiagramPoint>; holes: ReadonlyArray<ReadonlyArray<DiagramPoint>> }>
export type DiagramRegionOptions = Readonly<{ tolerance?: number; maxBooleanCells?: number }>
export type DiagramPointClassification = "inside" | "outside" | "boundary"
export type DiagramSegmentClassification = Readonly<{ relation: "inside" | "outside" | "crossing" | "touching"; hasInteriorPoints: boolean; hasExteriorPoints: boolean; boundaryIntersections: ReadonlyArray<DiagramPoint> }>
export type DiagramRegionRelation = "disjoint" | "touching" | "overlapping" | "contained" | "contains" | "equal"
export type DiagramRegionRelationship = Readonly<{
  relation: DiagramRegionRelation
  interiorsIntersect: boolean
  boundariesIntersect: boolean
  equal: boolean
  /** True only when all of A lies in B and no boundary point of A touches B. */
  aStrictlyContainedInB: boolean
  /** True only when all of A lies in B; boundary contact is allowed. */
  aContainedInB: boolean
  bStrictlyContainedInA: boolean
  bContainedInA: boolean
}>

export const DIAGRAM_REGION_DEFAULT_TOLERANCE = 1e-9
const freezeRegion = (components: DiagramRegionComponent[]): DiagramRegion => Object.freeze({ components: Object.freeze(components.map((component) => Object.freeze({
  outer: Object.freeze(component.outer.map(copyPoint)), holes: Object.freeze(component.holes.map((ring) => Object.freeze(ring.map(copyPoint)))),
}))) })
const copyPoint = (point: DiagramPoint): DiagramPoint => Object.freeze({ x: point.x, y: point.y })

export function emptyRegion(): DiagramRegion { return freezeRegion([]) }

export function createRectangleRegion(rect: DiagramRect, options: DiagramRegionOptions = {}): DiagramRegion {
  assertFinite(rect.x, "rectangle.x"); assertFinite(rect.y, "rectangle.y"); assertFinite(rect.width, "rectangle.width"); assertFinite(rect.height, "rectangle.height")
  if (rect.width <= tolerance(options) || rect.height <= tolerance(options)) throw new TypeError("Region rectangle must have positive width and height")
  return createPolygonRegion([{ x: rect.x, y: rect.y }, { x: rect.x + rect.width, y: rect.y }, { x: rect.x + rect.width, y: rect.y + rect.height }, { x: rect.x, y: rect.y + rect.height }], options)
}

export function createPolygonRegion(outer: ReadonlyArray<DiagramPoint>, options: DiagramRegionOptions = {}): DiagramRegion {
  return createPolygonWithHolesRegion(outer, [], options)
}

export function createPolygonWithHolesRegion(outer: ReadonlyArray<DiagramPoint>, holes: ReadonlyArray<ReadonlyArray<DiagramPoint>>, options: DiagramRegionOptions = {}): DiagramRegion {
  const epsilon = tolerance(options)
  const normalizedOuter = normalizeRing(outer, epsilon)
  validateSimpleRing(normalizedOuter, epsilon)
  if (signedArea(normalizedOuter) < 0) normalizedOuter.reverse()
  const normalizedHoles = holes.map((hole) => {
    const ring = normalizeRing(hole, epsilon)
    validateSimpleRing(ring, epsilon)
    if (pointInRing(ring[0]!, normalizedOuter, epsilon) !== "inside" || ringsIntersect(ring, normalizedOuter, epsilon)) throw new TypeError("Region hole must be strictly inside its outer contour")
    if (signedArea(ring) > 0) ring.reverse()
    return ring
  })
  for (let i = 0; i < normalizedHoles.length; i++) for (let j = i + 1; j < normalizedHoles.length; j++) {
    const a = normalizedHoles[i]!, b = normalizedHoles[j]!
    if (ringsIntersect(a, b, epsilon) || pointInRing(a[0]!, b, epsilon) !== "outside" || pointInRing(b[0]!, a, epsilon) !== "outside") throw new TypeError("Region holes must not touch, overlap, or contain one another")
  }
  return freezeRegion([{ outer: normalizedOuter, holes: normalizedHoles }])
}

export function createRegionFromComponents(components: ReadonlyArray<DiagramRegionComponent>, options: DiagramRegionOptions = {}): DiagramRegion {
  if (!components.length) return emptyRegion()
  const result = components.map((component) => createPolygonWithHolesRegion(component.outer, component.holes, options).components[0]!)
  const epsilon = tolerance(options)
  for (let i = 0; i < result.length; i++) for (let j = i + 1; j < result.length; j++) {
    const a = result[i]!, b = result[j]!
    const relation = relateRegions(freezeRegion([a]), freezeRegion([b]), options)
    if (["overlapping", "contained", "contains", "equal"].includes(relation.relation) || componentsShareEdge(a, b, epsilon)) throw new TypeError("Region components must not overlap in their interiors or share boundary edges")
  }
  return freezeRegion(result)
}

/** Validates, copies, canonicalizes winding, and freezes an existing serializable region value. */
export function normalizeRegion(region: DiagramRegion, options: DiagramRegionOptions = {}): DiagramRegion {
  if (!region || !Array.isArray(region.components)) throw new TypeError("Region must contain a components array")
  return createRegionFromComponents(region.components, options)
}

/** Converts closed line-only contours. Curved segments are rejected; callers must flatten them explicitly first. */
export function createRegionFromContours(contours: ReadonlyArray<DiagramPathContour>, options: DiagramRegionOptions = {}): DiagramRegion {
  const outerRings: DiagramPoint[][] = [], holeRings: DiagramPoint[][] = []
  for (const contour of contours) {
    if (!contour.closed || contour.segments.length === 0 || contour.segments.some((segment) => segment.kind !== "line")) throw new TypeError("Region contours must be closed line-only contours")
    const firstSegment = contour.segments[0]!
    if (firstSegment.kind !== "line") throw new TypeError("Region contours must be line-only")
    const ring = [firstSegment.start]
    for (let i = 0; i < contour.segments.length; i++) {
      const segment = contour.segments[i]!
      if (segment.kind !== "line") throw new TypeError("Region contours must be line-only")
      const next = contour.segments[(i + 1) % contour.segments.length]!
      if (next.kind !== "line" || !samePoint(segment.end, next.start, tolerance(options))) throw new TypeError("Region contour segments must join end-to-start")
      ring.push(segment.end)
    }
    ;(contour.hole ? holeRings : outerRings).push(ring)
  }
  const components = outerRings.map((outer) => ({ outer, holes: holeRings.filter((hole) => pointInRing(hole[0]!, outer, tolerance(options)) === "inside") }))
  if (components.reduce((count, c) => count + c.holes.length, 0) !== holeRings.length) throw new TypeError("Every hole contour must belong to exactly one outer contour")
  return createRegionFromComponents(components, options)
}

export function validateRegion(region: DiagramRegion, options: DiagramRegionOptions = {}): Readonly<{ valid: boolean; errors: ReadonlyArray<string> }> {
  try { createRegionFromComponents(region.components, options); return { valid: true, errors: [] } }
  catch (error) { return { valid: false, errors: [error instanceof Error ? error.message : "Invalid region"] } }
}

export function regionArea(region: DiagramRegion): number {
  const area = region.components.reduce((total, c) => total + Math.abs(signedArea(c.outer)) - c.holes.reduce((sum, h) => sum + Math.abs(signedArea(h)), 0), 0)
  if (!Number.isFinite(area) || area < 0) throw new RangeError("Region area is outside the finite numeric range")
  return area
}
export function regionBounds(region: DiagramRegion): DiagramRect | null {
  const points = region.components.flatMap((c) => c.outer)
  if (!points.length) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y) }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

export function classifyRegionPoint(region: DiagramRegion, point: DiagramPoint, options: DiagramRegionOptions = {}): DiagramPointClassification {
  assertFinite(point.x, "point.x"); assertFinite(point.y, "point.y")
  const epsilon = tolerance(options)
  let boundary = false
  for (const component of region.components) {
    const outer = pointInRing(point, component.outer, epsilon)
    if (outer === "boundary") boundary = true
    if (outer === "outside") continue
    let inHole = false
    for (const hole of component.holes) { const hit = pointInRing(point, hole, epsilon); if (hit === "boundary") boundary = true; if (hit !== "outside") inHole = true }
    if (!inHole && outer === "inside") return "inside"
  }
  return boundary ? "boundary" : "outside"
}

export function classifyRegionSegment(region: DiagramRegion, start: DiagramPoint, end: DiagramPoint, options: DiagramRegionOptions = {}): DiagramSegmentClassification {
  assertFinite(start.x, "start.x"); assertFinite(start.y, "start.y"); assertFinite(end.x, "end.x"); assertFinite(end.y, "end.y")
  const epsilon = tolerance(options)
  const hits: DiagramPoint[] = []
  for (const ring of region.components.flatMap((c) => [c.outer, ...c.holes])) for (let i = 0; i < ring.length; i++) {
    const hit = segmentIntersection(start, end, ring[i]!, ring[(i + 1) % ring.length]!, epsilon)
    if (hit && !hits.some((point) => samePoint(point, hit, epsilon))) hits.push(hit)
  }
  const dx = end.x - start.x, dy = end.y - start.y, lengthSquared = dx * dx + dy * dy
  const splitPoints = [start, ...hits, end].sort((a, b) => {
    const ta = lengthSquared ? ((a.x - start.x) * dx + (a.y - start.y) * dy) / lengthSquared : 0
    const tb = lengthSquared ? ((b.x - start.x) * dx + (b.y - start.y) * dy) / lengthSquared : 0
    return ta - tb
  }).filter((point, index, all) => index === 0 || !samePoint(point, all[index - 1]!, epsilon))
  const samples = [...splitPoints]
  for (let i = 0; i < splitPoints.length - 1; i++) samples.push({ x: (splitPoints[i]!.x + splitPoints[i + 1]!.x) / 2, y: (splitPoints[i]!.y + splitPoints[i + 1]!.y) / 2 })
  const classes = samples.map((p) => classifyRegionPoint(region, p, options))
  const inRegion = classes.includes("inside"), outRegion = classes.includes("outside"), onBoundary = classes.includes("boundary")
  return { relation: inRegion && outRegion ? "crossing" : inRegion ? "inside" : onBoundary ? "touching" : "outside", hasInteriorPoints: inRegion, hasExteriorPoints: outRegion, boundaryIntersections: hits }
}

export function relateRegions(a: DiagramRegion, b: DiagramRegion, options: DiagramRegionOptions = {}): DiagramRegionRelationship {
  const epsilon = tolerance(options)
  if (!a.components.length || !b.components.length) {
    const equal = !a.components.length && !b.components.length
    return { relation: equal ? "equal" : "disjoint", interiorsIntersect: false, boundariesIntersect: false, equal, aStrictlyContainedInB: equal, aContainedInB: equal, bStrictlyContainedInA: equal, bContainedInA: equal }
  }
  const ar = a.components.flatMap((c) => [c.outer, ...c.holes]), br = b.components.flatMap((c) => [c.outer, ...c.holes])
  let boundariesIntersect = false, interiorsIntersect = false
  for (const ra of ar) for (const rb of br) if (ringsIntersect(ra, rb, epsilon)) boundariesIntersect = true
  for (const c of a.components) for (const point of c.outer) if (classifyRegionPoint(b, point, options) === "inside") interiorsIntersect = true
  for (const c of b.components) for (const point of c.outer) if (classifyRegionPoint(a, point, options) === "inside") interiorsIntersect = true
  for (const c of a.components) for (const ring of [c.outer, ...c.holes]) for (let i = 0; i < ring.length; i++) if (classifyRegionSegment(b, ring[i]!, ring[(i + 1) % ring.length]!, options).hasInteriorPoints) interiorsIntersect = true
  for (const c of b.components) for (const ring of [c.outer, ...c.holes]) for (let i = 0; i < ring.length; i++) if (classifyRegionSegment(a, ring[i]!, ring[(i + 1) % ring.length]!, options).hasInteriorPoints) interiorsIntersect = true
  const contained = (source: DiagramRegion, target: DiagramRegion) => source.components.every((component) => {
    if (!component.outer.every((point) => classifyRegionPoint(target, point, options) !== "outside")) return false
    for (const ring of [component.outer, ...component.holes]) for (let i = 0; i < ring.length; i++) if (classifyRegionSegment(target, ring[i]!, ring[(i + 1) % ring.length]!, options).hasExteriorPoints) return false
    return target.components.every((targetComponent) => targetComponent.holes.every((hole) => hole.every((point) => classifyRegionPoint(source, point, options) !== "inside")))
  })
  const aContainedInB = contained(a, b)
  const bContainedInA = contained(b, a)
  const equal = aContainedInB && bContainedInA && Math.abs(regionArea(a) - regionArea(b)) <= epsilon && sameRegionContours(a, b, epsilon)
  const aStrictlyContainedInB = aContainedInB && !boundariesIntersect, bStrictlyContainedInA = bContainedInA && !boundariesIntersect
  let relation: DiagramRegionRelation
  if (equal) relation = "equal"
  else if (aContainedInB) relation = "contained"
  else if (bContainedInA) relation = "contains"
  else if (interiorsIntersect) relation = "overlapping"
  else if (boundariesIntersect) relation = "touching"
  else relation = "disjoint"
  return { relation, interiorsIntersect, boundariesIntersect, equal, aStrictlyContainedInB, aContainedInB, bStrictlyContainedInA, bContainedInA }
}

/** Orthogonal polygon boolean union. Angled edges are rejected; no bounding-box fallback is used. */
export function unionRegions(regions: ReadonlyArray<DiagramRegion>, options: DiagramRegionOptions = {}): DiagramRegion {
  return orthogonalBoolean(regions, (values) => values.some(Boolean), options)
}

/** Subtracts every exclusion from base, preserving holes and disconnected results. */
export function subtractRegions(base: DiagramRegion, exclusions: ReadonlyArray<DiagramRegion>, options: DiagramRegionOptions = {}): DiagramRegion {
  return orthogonalBoolean([base, ...exclusions], (values) => Boolean(values[0]) && !values.slice(1).some(Boolean), options)
}

export function intersectRegions(a: DiagramRegion, b: DiagramRegion, options: DiagramRegionOptions = {}): DiagramRegion {
  return orthogonalBoolean([a, b], (values) => values.every(Boolean), options)
}

function orthogonalBoolean(regions: ReadonlyArray<DiagramRegion>, predicate: (values: boolean[]) => boolean, options: DiagramRegionOptions): DiagramRegion {
  if (!regions.length) return emptyRegion()
  const epsilon = tolerance(options)
  const normalizedRegions = regions.map((region) => normalizeRegion(region, options))
  for (const region of normalizedRegions) for (const component of region.components) for (const ring of [component.outer, ...component.holes]) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!
      if (Math.abs(a.x - b.x) > epsilon && Math.abs(a.y - b.y) > epsilon) throw new TypeError("Boolean region operations currently support orthogonal contours only")
    }
  }
  const points = normalizedRegions.flatMap((region) => region.components.flatMap((c) => [c.outer, ...c.holes].flatMap((ring) => ring)))
  const xs = uniqueSorted(points.map((p) => p.x), epsilon)
  const ys = uniqueSorted(points.map((p) => p.y), epsilon)
  if (xs.length < 2 || ys.length < 2) return emptyRegion()
  const cells = (xs.length - 1) * (ys.length - 1)
  const maxCells = options.maxBooleanCells ?? 250_000
  if (!Number.isSafeInteger(maxCells) || maxCells < 1) throw new TypeError("maxBooleanCells must be a positive safe integer")
  if (cells > maxCells) throw new RangeError(`Orthogonal boolean arrangement has ${cells} cells; limit is ${maxCells}`)
  const occupied: boolean[][] = []
  for (let xi = 0; xi < xs.length - 1; xi++) {
    const column: boolean[] = []
    for (let yi = 0; yi < ys.length - 1; yi++) {
      const point = { x: xs[xi]! / 2 + xs[xi + 1]! / 2, y: ys[yi]! / 2 + ys[yi + 1]! / 2 }
      column.push(predicate(normalizedRegions.map((region) => classifyRegionPoint(region, point, { tolerance: 0 }) === "inside")))
    }
    occupied.push(column)
  }
  const edges = new Map<string, Edge>()
  const add = (a: DiagramPoint, b: DiagramPoint) => {
    const key = `${pointKey(a)}>${pointKey(b)}`, reverse = `${pointKey(b)}>${pointKey(a)}`
    if (edges.has(reverse)) edges.delete(reverse); else edges.set(key, { a, b })
  }
  for (let xi = 0; xi < xs.length - 1; xi++) for (let yi = 0; yi < ys.length - 1; yi++) if (occupied[xi]![yi]) {
    const left = xs[xi]!, right = xs[xi + 1]!, bottom = ys[yi]!, top = ys[yi + 1]!
    if (yi === 0 || !occupied[xi]![yi - 1]) add({ x: left, y: bottom }, { x: right, y: bottom })
    if (xi === xs.length - 2 || !occupied[xi + 1]![yi]) add({ x: right, y: bottom }, { x: right, y: top })
    if (yi === ys.length - 2 || !occupied[xi]![yi + 1]) add({ x: right, y: top }, { x: left, y: top })
    if (xi === 0 || !occupied[xi - 1]![yi]) add({ x: left, y: top }, { x: left, y: bottom })
  }
  const loops: DiagramPoint[][] = []
  while (edges.size) {
    const first = edges.values().next().value as Edge
    edges.delete(`${pointKey(first.a)}>${pointKey(first.b)}`)
    const ring = [first.a, first.b]
    let previous = first.a, current = first.b
    while (!samePoint(current, ring[0]!, epsilon)) {
      const choices = [...edges.values()].filter((edge) => samePoint(edge.a, current, epsilon))
      if (!choices.length) throw new TypeError("Orthogonal boolean produced an open contour")
      choices.sort((a, b) => turnPriority(previous, current, a.b) - turnPriority(previous, current, b.b))
      const next = choices[0]!
      edges.delete(`${pointKey(next.a)}>${pointKey(next.b)}`)
      previous = current; current = next.b; ring.push(current)
      if (ring.length > cells * 4 + 4) throw new TypeError("Orthogonal boolean contour tracing did not converge")
    }
    ring.pop()
    const clean = simplifyOrthogonalRing(ring)
    if (clean.length >= 4 && Math.abs(signedArea(clean)) > epsilon * epsilon) loops.push(clean)
  }
  const outers = loops.filter((ring) => signedArea(ring) > 0).map((outer) => ({ outer, holes: [] as DiagramPoint[][] }))
  for (const hole of loops.filter((ring) => signedArea(ring) < 0)) {
    const owner = outers.filter((component) => pointInRing(hole[0]!, component.outer, epsilon) !== "outside").sort((a, b) => Math.abs(signedArea(a.outer)) - Math.abs(signedArea(b.outer)))[0]
    if (!owner) throw new TypeError("Orthogonal boolean produced a hole without an owning component")
    owner.holes.push(hole)
  }
  return createRegionFromComponents(outers, options)
}

type Edge = { a: DiagramPoint; b: DiagramPoint }
function pointKey(p: DiagramPoint): string { return `${p.x},${p.y}` }
function uniqueSorted(values: number[], epsilon: number): number[] { values.sort((a, b) => a - b); return values.filter((value, i) => i === 0 || Math.abs(value - values[i - 1]!) > epsilon) }
function turnPriority(previous: DiagramPoint, current: DiagramPoint, next: DiagramPoint): number {
  const incoming = Math.atan2(current.y - previous.y, current.x - previous.x), outgoing = Math.atan2(next.y - current.y, next.x - current.x)
  const turn = (outgoing - incoming + Math.PI * 2) % (Math.PI * 2)
  return turn <= Math.PI / 4 ? 0 : turn <= Math.PI * 3 / 4 ? 1 : turn <= Math.PI * 5 / 4 ? 2 : turn <= Math.PI * 7 / 4 ? 3 : 4
}
function simplifyOrthogonalRing(points: DiagramPoint[]): DiagramPoint[] {
  let ring = points.map((point) => ({ ...point })), changed = true
  while (changed && ring.length > 3) { changed = false; for (let i = 0; i < ring.length; i++) { const a = ring[(i + ring.length - 1) % ring.length]!, b = ring[i]!, c = ring[(i + 1) % ring.length]!; if ((a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y)) { ring.splice(i, 1); changed = true; break } } }
  return ring
}
function sameRegionContours(a: DiagramRegion, b: DiagramRegion, epsilon: number): boolean {
  const canonical = (region: DiagramRegion) => region.components.map((c) => [canonicalRing(c.outer, epsilon), ...c.holes.map((h) => canonicalRing(h, epsilon)).sort()]).map((c) => c.join("|")).sort().join(";")
  return canonical(a) === canonical(b)
}
function canonicalRing(ring: ReadonlyArray<DiagramPoint>, epsilon: number): string {
  const values = ring.map((p) => `${Math.round(p.x / Math.max(epsilon, Number.EPSILON))}:${Math.round(p.y / Math.max(epsilon, Number.EPSILON))}`)
  const rotations = values.map((_, i) => values.slice(i).concat(values.slice(0, i)).join(","))
  return rotations.sort()[0]!
}

function tolerance(options: DiagramRegionOptions): number { const value = options.tolerance ?? DIAGRAM_REGION_DEFAULT_TOLERANCE; if (!Number.isFinite(value) || value < 0) throw new TypeError("Region tolerance must be a finite non-negative number"); return value }
function assertFinite(value: number, label: string): void { if (!Number.isFinite(value)) throw new TypeError(`${label} must be finite`) }
function normalizeRing(ring: ReadonlyArray<DiagramPoint>, epsilon: number): DiagramPoint[] {
  if (!Array.isArray(ring) || ring.length < 3) throw new TypeError("Region contour must have at least three vertices")
  const points: DiagramPoint[] = []
  for (const point of ring) { assertFinite(point.x, "contour.x"); assertFinite(point.y, "contour.y"); if (!points.length || !samePoint(points[points.length - 1]!, point, epsilon)) points.push({ x: point.x, y: point.y }) }
  if (points.length > 1 && samePoint(points[0]!, points[points.length - 1]!, epsilon)) points.pop()
  const area = signedArea(points)
  if (!Number.isFinite(area)) throw new RangeError("Region contour area is outside the finite numeric range")
  if (points.length < 3 || Math.abs(area) <= epsilon * epsilon) throw new TypeError("Region contour is degenerate")
  return points
}
function signedArea(ring: ReadonlyArray<DiagramPoint>): number {
  if (!ring.length) return 0
  const origin = ring[0]!
  let area = 0, correction = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!
    const term = (a.x - origin.x) * (b.y - origin.y) - (b.x - origin.x) * (a.y - origin.y)
    const adjusted = term - correction, next = area + adjusted
    correction = next - area - adjusted; area = next
  }
  return area / 2
}
function pointInRing(point: DiagramPoint, ring: ReadonlyArray<DiagramPoint>, epsilon: number): DiagramPointClassification {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]!, b = ring[i]!
    if (pointOnSegment(point, a, b, epsilon)) return "boundary"
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside ? "inside" : "outside"
}
function pointOnSegment(p: DiagramPoint, a: DiagramPoint, b: DiagramPoint, e: number): boolean { const cross = (p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x); return Math.abs(cross) <= e * Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)) && p.x >= Math.min(a.x, b.x) - e && p.x <= Math.max(a.x, b.x) + e && p.y >= Math.min(a.y, b.y) - e && p.y <= Math.max(a.y, b.y) + e }
function segmentIntersection(a: DiagramPoint, b: DiagramPoint, c: DiagramPoint, d: DiagramPoint, e: number): DiagramPoint | null {
  const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x)
  if (Math.abs(den) <= e) return pointOnSegment(a, c, d, e) ? { ...a } : pointOnSegment(c, a, b, e) ? { ...c } : null
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den, u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den
  return t >= -e && t <= 1 + e && u >= -e && u <= 1 + e ? { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) } : null
}
function ringsIntersect(a: ReadonlyArray<DiagramPoint>, b: ReadonlyArray<DiagramPoint>, e: number): boolean { for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) if (segmentIntersection(a[i]!, a[(i + 1) % a.length]!, b[j]!, b[(j + 1) % b.length]!, e)) return true; return false }
function componentsShareEdge(a: DiagramRegionComponent, b: DiagramRegionComponent, e: number): boolean {
  const ar = [a.outer, ...a.holes], br = [b.outer, ...b.holes]
  for (const first of ar) for (const second of br) for (let i = 0; i < first.length; i++) for (let j = 0; j < second.length; j++) {
    const p = first[i]!, q = first[(i + 1) % first.length]!, r = second[j]!, s = second[(j + 1) % second.length]!
    if (Math.abs((q.x - p.x) * (s.y - r.y) - (q.y - p.y) * (s.x - r.x)) > e) continue
    const useX = Math.abs(q.x - p.x) >= Math.abs(q.y - p.y)
    const firstMin = Math.min(useX ? p.x : p.y, useX ? q.x : q.y), firstMax = Math.max(useX ? p.x : p.y, useX ? q.x : q.y)
    const secondMin = Math.min(useX ? r.x : r.y, useX ? s.x : s.y), secondMax = Math.max(useX ? r.x : r.y, useX ? s.x : s.y)
    if (Math.min(firstMax, secondMax) - Math.max(firstMin, secondMin) > e && segmentIntersection(p, q, r, s, e)) return true
  }
  return false
}
function validateSimpleRing(ring: ReadonlyArray<DiagramPoint>, e: number): void { for (let i = 0; i < ring.length; i++) for (let j = i + 1; j < ring.length; j++) { if (j === i + 1 || (i === 0 && j === ring.length - 1)) continue; if (segmentIntersection(ring[i]!, ring[(i + 1) % ring.length]!, ring[j]!, ring[(j + 1) % ring.length]!, e)) throw new TypeError("Region contour must not self-intersect") } }
function samePoint(a: DiagramPoint, b: DiagramPoint, e: number): boolean { return Math.abs(a.x - b.x) <= e && Math.abs(a.y - b.y) <= e }
function failSegment(): never { throw new TypeError("Region contours must be line-only") }

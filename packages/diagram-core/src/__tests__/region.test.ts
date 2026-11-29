import { describe, expect, it } from "vitest"
import { classifyRegionPoint, classifyRegionSegment, createPolygonRegion, createPolygonWithHolesRegion, createRectangleRegion, createDiagramEngine, intersectRegions, normalizeRegion, queryDiagramEntitiesRegionRelationship, queryDiagramEntityRegionRelationship, regionArea, relateRegions, serializeScene, subtractRegions, unionRegions, validateRegion } from ".."

const rect = (x: number, y: number, width: number, height: number) => createRectangleRegion({ x, y, width, height })

describe("public orthogonal region geometry", () => {
  it("unions overlapping rectangles and preserves the exact area", () => {
    const result = unionRegions([rect(0, 0, 10, 10), rect(5, 5, 10, 10)])
    expect(regionArea(result)).toBe(175)
    expect(classifyRegionPoint(result, { x: 14, y: 14 })).toBe("inside")
    expect(result.components).toHaveLength(1)
  })

  it("handles disjoint rectangles, shared vertices, and coincident boundaries", () => {
    expect(unionRegions([rect(0, 0, 2, 2), rect(5, 0, 2, 2)]).components).toHaveLength(2)
    expect(intersectRegions(rect(0, 0, 2, 2), rect(2, 2, 2, 2)).components).toHaveLength(0)
    const vertexUnion = unionRegions([rect(0, 0, 2, 2), rect(2, 2, 2, 2)])
    expect(regionArea(vertexUnion)).toBe(8)
    expect(validateRegion(vertexUnion).valid).toBe(true)
    expect(regionArea(intersectRegions(rect(0, 0, 4, 4), rect(0, 0, 4, 4)))).toBe(16)
  })

  it("produces an L-shaped concave result from a rectangular subtraction", () => {
    const result = subtractRegions(rect(0, 0, 10, 10), [rect(5, 0, 5, 5)])
    expect(regionArea(result)).toBe(75)
    expect(result.components[0]?.outer.length).toBeGreaterThan(4)
    expect(classifyRegionPoint(result, { x: 2, y: 8 })).toBe("inside")
    expect(classifyRegionPoint(result, { x: 8, y: 2 })).toBe("outside")
    expect(relateRegions(rect(1, 6, 2, 2), result).relation).toBe("contained")
    expect(relateRegions(rect(1, 1, 2, 2), result).relation).toBe("contained")
    expect(relateRegions(rect(6, 1, 2, 2), result).relation).toBe("disjoint")
    expect(relateRegions(rect(4, 1, 2, 2), rect(5, 0, 5, 5)).relation).toBe("overlapping")
  })

  it("preserves a hole and classifies a segment through it", () => {
    const result = subtractRegions(rect(0, 0, 20, 20), [rect(5, 5, 10, 10)])
    expect(result.components[0]?.holes).toHaveLength(1)
    expect(classifyRegionPoint(result, { x: 10, y: 10 })).toBe("outside")
    expect(classifyRegionSegment(result, { x: 0, y: 10 }, { x: 20, y: 10 }).relation).toBe("crossing")
    expect(relateRegions(rect(3, 8, 4, 4), result).relation).toBe("overlapping")
    expect(relateRegions(rect(8, 8, 2, 2), result).relation).toBe("disjoint")
    expect(classifyRegionPoint(result, { x: 5, y: 10 })).toBe("boundary")
    expect(classifyRegionSegment(result, { x: -5, y: 0 }, { x: 0, y: 0 }).relation).toBe("touching")
  })

  it("subtracts overlapping exclusions without leaving excluded interior", () => {
    const base = rect(0, 0, 20, 20)
    const result = subtractRegions(base, [rect(5, 5, 8, 8), rect(10, 5, 8, 8)])
    expect(regionArea(result)).toBe(400 - 13 * 8)
    expect(classifyRegionPoint(result, { x: 12, y: 8 })).toBe("outside")
  })

  it("retains disconnected components and handles complete subtraction", () => {
    const result = subtractRegions(rect(0, 0, 30, 10), [rect(10, -1, 10, 12)])
    expect(result.components).toHaveLength(2)
    expect(classifyRegionPoint(result, { x: 5, y: 5 })).toBe("inside")
    expect(classifyRegionPoint(result, { x: 25, y: 5 })).toBe("inside")
    expect(relateRegions(rect(5, 2, 20, 6), result).aContainedInB).toBe(false)
    expect(subtractRegions(rect(0, 0, 2, 2), [rect(-1, -1, 5, 5)]).components).toHaveLength(0)
  })

  it("intersects and distinguishes boundary contact, containment, and equality", () => {
    expect(regionArea(intersectRegions(rect(0, 0, 10, 10), rect(5, 5, 10, 10)))).toBe(25)
    expect(relateRegions(rect(0, 0, 2, 2), rect(2, 0, 2, 2)).relation).toBe("touching")
    expect(relateRegions(rect(0, 0, 1, 1), rect(0, 0, 4, 4))).toMatchObject({ relation: "contained", aContainedInB: true, aStrictlyContainedInB: false })
    expect(relateRegions(rect(0, 0, 4, 4), rect(0, 0, 4, 4)).relation).toBe("equal")
  })

  it("rejects invalid topology and angled boolean input", () => {
    expect(() => createPolygonRegion([{ x: 0, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }, { x: 4, y: 0 }])).toThrow()
    const angled = createPolygonRegion([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 2, y: 2 }])
    expect(validateRegion(angled).valid).toBe(true)
    expect(() => unionRegions([angled])).toThrow(/orthogonal/)
    expect(() => createPolygonRegion([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }])).not.toThrow()
    expect(() => createPolygonWithHolesRegion([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], [[{ x: 12, y: 2 }, { x: 14, y: 2 }, { x: 14, y: 4 }, { x: 12, y: 4 }]])).toThrow(/strictly inside/)
    expect(() => createPolygonWithHolesRegion([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], [[{ x: 2, y: 2 }, { x: 8, y: 2 }, { x: 5, y: 8 }]])).not.toThrow()
  })

  it("does not mutate constructor inputs", () => {
    const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
    const before = structuredClone(points)
    const region = createPolygonRegion(points)
    subtractRegions(region, [rect(2, 2, 3, 3)])
    expect(points).toEqual(before)
  })

  it("queries actual resolved line geometry and preserves document state", () => {
    const engine = createDiagramEngine({ shapes: [{ id: "diagonal", kind: "shape", shape: "line", x: 0, y: 0, width: 10, height: 10, points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }] })
    const region = rect(0, 6, 4, 2)
    const before = serializeScene(engine.getScene())
    const revision = engine.getDocumentRevision()
    const result = queryDiagramEntityRegionRelationship(engine, "diagonal", region, { mode: "centerline" })
    expect(result).toMatchObject({ id: "diagonal", status: "evaluated", precision: "linear", relation: "disjoint" })
    expect(queryDiagramEntityRegionRelationship(engine, "diagonal", region, { mode: "bounds" }).status).toBe("indeterminate")
    expect(queryDiagramEntitiesRegionRelationship(engine, region, { entityIds: ["diagonal"], mode: "centerline" })).toHaveLength(1)
    expect(serializeScene(engine.getScene())).toEqual(before)
    expect(engine.getDocumentRevision()).toBe(revision)
  })

  it("evaluates rotated filled rectangles in resolved world coordinates and rejects stroke claims", () => {
    const engine = createDiagramEngine({ shapes: [{ id: "rotated", kind: "shape", shape: "rect", x: 0, y: 0, width: 10, height: 4, rotation: 45 }] })
    const result = queryDiagramEntityRegionRelationship(engine, "rotated", rect(3, -2, 2, 2), { mode: "fill" })
    expect(result.status).toBe("evaluated")
    expect(result.precision).toBe("polygonal")
    expect(queryDiagramEntityRegionRelationship(engine, "rotated", rect(3, -2, 2, 2), { mode: "stroke" })).toMatchObject({ status: "unsupported", intersects: null })
  })

  it("keeps deterministic rectangle boolean invariants across seeded fixtures", () => {
    let seed = 0xaff1
    const next = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % 20 }
    for (let i = 0; i < 24; i++) {
      const a = rect(next() - 10, next() - 10, next() + 1, next() + 1)
      const b = rect(next() - 10, next() - 10, next() + 1, next() + 1)
      const ab = unionRegions([a, b]), ba = unionRegions([b, a])
      expect(regionArea(ab)).toBe(regionArea(ba))
      expect(regionArea(intersectRegions(a, b))).toBe(regionArea(intersectRegions(b, a)))
      expect(regionArea(subtractRegions(a, []))).toBe(regionArea(a))
      expect(subtractRegions(a, [a]).components).toHaveLength(0)
      expect(validateRegion(subtractRegions(a, [b])).valid).toBe(true)
      expect(regionArea(subtractRegions(a, [b])) + regionArea(intersectRegions(a, b))).toBe(regionArea(a))
    }
  })

  it("handles large translated coordinates and rejects non-finite derived area", () => {
    const shifted = rect(-1e9, -1e9, 100, 100)
    expect(regionArea(shifted)).toBe(10_000)
    expect(() => rect(0, 0, 1e200, 1e200)).toThrow()
  })

  it("normalizes idempotently without retaining caller-owned arrays", () => {
    const input = { components: [{ outer: [{ x: 0, y: 0 }, { x: 0, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 0 }], holes: [] }] }
    const once = normalizeRegion(input), twice = normalizeRegion(once)
    expect(twice).toEqual(once)
    expect(once.components[0]?.outer).not.toBe(input.components[0]?.outer)
    expect(Object.isFrozen(once.components[0]?.outer)).toBe(true)
  })

  it("queries nested group descendants without filling empty gaps", () => {
    const engine = createDiagramEngine({
      shapes: [
        { id: "left", kind: "shape", shape: "rect", x: 0, y: 0, width: 2, height: 2 },
        { id: "right", kind: "shape", shape: "rect", x: 20, y: 0, width: 2, height: 2 },
      ],
      groups: [
        { id: "inner", kind: "group", childIds: ["left"], x: 5, y: 0 },
        { id: "outer", kind: "group", childIds: ["inner", "right"], x: 5, y: 0 },
      ],
    })
    expect(queryDiagramEntityRegionRelationship(engine, "outer", rect(13, 0, 4, 2), { mode: "fill" })).toMatchObject({ id: "outer", status: "evaluated", relation: "disjoint" })
    expect(queryDiagramEntityRegionRelationship(engine, "left", rect(10, 0, 2, 2), { mode: "fill" })).toMatchObject({ status: "evaluated", relation: "equal" })
  })

  it("keeps closed unfilled outlines out of fill queries", () => {
    const engine = createDiagramEngine({ shapes: [{
      id: "outline", kind: "shape", shape: "custom", x: 0, y: 0, width: 10, height: 10,
      visualStyle: { fill: "none", stroke: "black" },
      pathContours: [{ closed: true, segments: [
        { kind: "line", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } },
        { kind: "line", start: { x: 10, y: 0 }, end: { x: 10, y: 10 } },
        { kind: "line", start: { x: 10, y: 10 }, end: { x: 0, y: 10 } },
        { kind: "line", start: { x: 0, y: 10 }, end: { x: 0, y: 0 } },
      ] }],
    }] })
    expect(queryDiagramEntityRegionRelationship(engine, "outline", rect(4, 4, 2, 2), { mode: "fill" })).toMatchObject({ status: "evaluated", relation: "disjoint" })
  })
})

import { performance } from "node:perf_hooks"
import { createDiagramEngine, createRectangleRegion, createPolygonRegion, createPolygonWithHolesRegion, unionRegions, subtractRegions, intersectRegions, classifyRegionPoint, classifyRegionSegment, queryDiagramEntitiesRegionRelationship } from "../packages/diagram-core/dist/index.js"

const summarize = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))] ?? 0
  return { p50Ms: at(0.50), p95Ms: at(0.95), p99Ms: at(0.99) }
}
const measure = (name, fn, warmup = 20, samples = 100) => {
  for (let i = 0; i < warmup; i++) fn()
  const values = []
  for (let i = 0; i < samples; i++) { const start = performance.now(); fn(); values.push(performance.now() - start) }
  return { name, warmup, samples, ...summarize(values) }
}

const base = createRectangleRegion({ x: -100, y: -80, width: 200, height: 160 })
const exclusions = Array.from({ length: 20 }, (_, i) => createRectangleRegion({ x: -90 + i * 8, y: -20 + (i % 3) * 20, width: 18, height: 32 }))
const concave = createPolygonRegion([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 100 }, { x: 0, y: 100 }])
const holed = createPolygonWithHolesRegion([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], [[{ x: 20, y: 20 }, { x: 80, y: 20 }, { x: 80, y: 80 }, { x: 20, y: 80 }]])
const points = Array.from({ length: 4 }, (_, i) => ({ x: i, y: i }))
const results = [
  measure("construct rectangle", () => createRectangleRegion({ x: 0, y: 0, width: 100, height: 60 })),
  measure("construct concave polygon", () => createPolygonRegion(concave.components[0].outer)),
  measure("construct region with hole", () => createPolygonWithHolesRegion(holed.components[0].outer, holed.components[0].holes)),
  measure("union 20 exclusions", () => unionRegions(exclusions), 5, 40),
  measure("difference base minus 20 exclusions", () => subtractRegions(base, exclusions), 5, 40),
  measure("intersection concave and holed", () => intersectRegions(concave, holed), 10, 60),
  measure("point classification", () => points.forEach((point) => classifyRegionPoint(holed, point))),
  measure("segment classification", () => classifyRegionSegment(holed, { x: -10, y: 50 }, { x: 110, y: 50 }), 20, 100),
]

const entityResults = []
for (const count of [100, 1_000, 10_000]) {
  const shapes = Array.from({ length: count }, (_, i) => ({ id: `shape-${i}`, kind: "shape", shape: "rect", x: (i % 100) * 3, y: Math.floor(i / 100) * 3, width: 2, height: 2 }))
  const engine = createDiagramEngine({ shapes })
  const warmup = count >= 10_000 ? 1 : 2, samples = count >= 10_000 ? 3 : 10
  entityResults.push({ name: `entity queries ${count}`, warmup, samples, ...(() => {
    for (let i = 0; i < warmup; i++) queryDiagramEntitiesRegionRelationship(engine, base, { mode: "fill" })
    const values = []
    for (let i = 0; i < samples; i++) { const start = performance.now(); queryDiagramEntitiesRegionRelationship(engine, base, { mode: "fill" }); values.push(performance.now() - start) }
    return summarize(values)
  })() })
}

if (globalThis.gc) globalThis.gc()
const heapUsedBytes = process.memoryUsage().heapUsed
console.log(JSON.stringify({ runtime: process.version, fixture: { exclusions: exclusions.length, concaveVertices: concave.components[0].outer.length, holeCount: holed.components[0].holes.length }, heapUsedBytes, regionOperations: results, entityQueries: entityResults }, null, 2))

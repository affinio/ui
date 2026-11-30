<script setup lang="ts">
import { computed, ref } from "vue"
import {
  classifyRegionPoint,
  createDiagramEngine,
  createRectangleRegion,
  intersectRegions,
  queryDiagramEntityRegionRelationship,
  regionArea,
  subtractRegions,
  unionRegions,
} from "@affino/diagram-core"

const rect = createRectangleRegion
const sheet = rect({ x: 20, y: 20, width: 380, height: 240 })
const exclusions = [rect({ x: 260, y: 20, width: 140, height: 60 }), rect({ x: 300, y: 50, width: 80, height: 70 }), rect({ x: 100, y: 90, width: 70, height: 70 })]
const excludedUnion = unionRegions(exclusions)
const available = subtractRegions(sheet, exclusions)
const overlap = intersectRegions(rect({ x: 320, y: 300, width: 120, height: 90 }), rect({ x: 390, y: 340, width: 120, height: 90 }))
const disconnected = subtractRegions(rect({ x: 20, y: 300, width: 280, height: 90 }), [rect({ x: 130, y: 290, width: 35, height: 110 })])

const engine = createDiagramEngine({ shapes: [
  { id: "candidate", kind: "shape", shape: "rect", x: 35, y: 35, width: 34, height: 28 },
  { id: "open-line", kind: "shape", shape: "line", x: 240, y: 72, width: 155, height: 0, points: [{ x: 0, y: 0 }, { x: 0, y: 58 }, { x: 155, y: 58 }] },
] })
const revision = ref(0)
const candidateGeometry = computed(() => { void revision.value; return engine.getGeometrySnapshot("candidate") })
const candidateQuery = computed(() => { void revision.value; return queryDiagramEntityRegionRelationship(engine, "candidate", available, { mode: "fill" }) })
const lineQuery = computed(() => { void revision.value; return queryDiagramEntityRegionRelationship(engine, "open-line", available, { mode: "centerline" }) })
const lineBoundsQuery = computed(() => { void revision.value; return queryDiagramEntityRegionRelationship(engine, "open-line", available, { mode: "bounds" }) })
const pointClass = computed(() => { void revision.value; const g = candidateGeometry.value; return g ? classifyRegionPoint(available, { x: g.bounds.x + g.bounds.width / 2, y: g.bounds.y + g.bounds.height / 2 }) : "outside" })
const area = (region: typeof available) => regionArea(region).toFixed(0)
const regionPath = (region: typeof available) => region.components.flatMap((component) => [component.outer, ...component.holes].map((ring) => `${ring.map((point, index) => `${index ? "L" : "M"}${point.x} ${point.y}`).join(" ")} Z`)).join(" ")
const drag = ref<{ pointerId: number; startX: number; startY: number; dx: number; dy: number } | null>(null)
const previewDelta = ref({ x: 0, y: 0 })
function pointerDown(event: PointerEvent) {
  if (!(event.target instanceof SVGElement) || !event.target.classList.contains("drag-target")) return
  const geometry = candidateGeometry.value
  if (!geometry) return
  drag.value = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, dx: 0, dy: 0 }
  ;(event.currentTarget as SVGSVGElement).setPointerCapture(event.pointerId)
}
function pointerMove(event: PointerEvent) {
  if (!drag.value || drag.value.pointerId !== event.pointerId) return
  const bounds = (event.currentTarget as SVGSVGElement).getBoundingClientRect()
  const dx = (event.clientX - drag.value.startX) * 460 / bounds.width
  const dy = (event.clientY - drag.value.startY) * 420 / bounds.height
  drag.value.dx = dx
  drag.value.dy = dy
  previewDelta.value = { x: dx, y: dy }
}
function pointerUp(event: PointerEvent) {
  if (!drag.value) return
  if (drag.value.dx || drag.value.dy) engine.dispatch({ type: "moveEntities", ids: ["candidate"], delta: { x: drag.value.dx, y: drag.value.dy } })
  revision.value++
  previewDelta.value = { x: 0, y: 0 }
  ;(event.currentTarget as SVGSVGElement).releasePointerCapture(event.pointerId)
  drag.value = null
}
</script>

<template>
  <main class="region-page">
    <header>
      <p class="eyebrow">Diagram Core · Geometry</p>
      <h1>Region Geometry</h1>
      <p>Inspect polygonal region operations and resolved geometry queries. Drag the blue rectangle into or across the available region, then release to evaluate its updated geometry.</p>
    </header>

    <section class="workspace">
      <svg viewBox="0 0 460 420" role="img" aria-label="Base region, exclusions, and movable diagram entities" @pointerdown="pointerDown" @pointermove="pointerMove" @pointerup="pointerUp" @pointercancel="pointerUp">
        <path :d="regionPath(sheet)" fill="#e8eef7" stroke="#64748b" stroke-width="1.5" />
        <path :d="regionPath(available)" fill="#d9f3e6" fill-rule="evenodd" stroke="#20835a" stroke-width="2" />
        <path :d="regionPath(excludedUnion)" fill="#ffd9d4" fill-rule="evenodd" stroke="#cc5448" stroke-width="1.5" />
        <rect v-if="candidateGeometry" :x="candidateGeometry.bounds.x + previewDelta.x" :y="candidateGeometry.bounds.y + previewDelta.y" :width="candidateGeometry.bounds.width" :height="candidateGeometry.bounds.height" rx="3" fill="#4677d5" fill-opacity=".8" stroke="#204c9b" stroke-width="2" class="drag-target" />
        <path v-if="engine.getGeometrySnapshot('open-line')?.path" :d="`M ${engine.getGeometrySnapshot('open-line')?.path?.map((p) => `${p.x} ${p.y}`).join(' L ')}`" fill="none" stroke="#693db5" stroke-width="3" />
        <text x="25" y="16">Base region − union of exclusions</text>
        <path :d="regionPath(disconnected)" transform="translate(0 0)" fill="#b8d0fc" fill-rule="evenodd" stroke="#3563bb" stroke-width="1.5" />
        <text x="25" y="410">Disconnected result: {{ disconnected.components.length }} components</text>
        <path :d="regionPath(overlap)" fill="#f4c75d" fill-rule="evenodd" stroke="#b18219" stroke-width="1.5" />
        <text x="322" y="295">Intersection</text>
      </svg>
      <aside>
        <h2>Live query</h2>
        <dl>
          <dt>Candidate fill</dt><dd>{{ candidateQuery.relation }} · {{ candidateQuery.precision }}</dd>
          <dt>Center point</dt><dd>{{ pointClass }}</dd>
          <dt>Open path centerline</dt><dd>{{ lineQuery.relation }} · {{ lineQuery.precision }}</dd>
          <dt>Open path bounds</dt><dd>{{ lineBoundsQuery.status }} · {{ lineBoundsQuery.precision }}</dd>
          <dt>Available area</dt><dd>{{ area(available) }}</dd>
          <dt>Excluded union area</dt><dd>{{ area(excludedUnion) }}</dd>
          <dt>Intersection area</dt><dd>{{ area(overlap) }}</dd>
        </dl>
        <p class="note">Red is the excluded union; green is the difference result. The purple line is queried as centerline geometry. Bounds only provide a conservative broad-phase answer.</p>
      </aside>
    </section>
  </main>
</template>

<style scoped>
.region-page { max-width: 1100px; margin: 0 auto; padding: 28px; color: #172033; }
header { max-width: 720px; margin-bottom: 20px; }
h1 { margin: 3px 0 8px; font-size: 32px; }
.eyebrow { color: #53657e; font-size: 12px; letter-spacing: .12em; text-transform: uppercase; }
.workspace { display: grid; grid-template-columns: minmax(420px, 1fr) 260px; gap: 22px; align-items: start; }
svg { width: 100%; height: auto; border: 1px solid #d4dbe5; border-radius: 12px; background: #fff; touch-action: none; }
svg text { fill: #39465b; font: 11px system-ui, sans-serif; }
.drag-target { cursor: grab; }
aside { padding: 16px; border: 1px solid #d4dbe5; border-radius: 12px; background: #fff; }
h2 { margin: 0 0 14px; font-size: 17px; }
dl { display: grid; grid-template-columns: 1fr; gap: 4px; margin: 0; }
dt { margin-top: 8px; color: #65728a; font-size: 12px; }
dd { margin: 0; font-weight: 600; }
.note { margin: 18px 0 0; color: #65728a; font-size: 13px; line-height: 1.5; }
@media (max-width: 760px) { .workspace { grid-template-columns: 1fr; } .region-page { padding: 18px; } }
</style>

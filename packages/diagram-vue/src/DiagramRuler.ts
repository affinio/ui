import { computed, defineComponent, h, ref } from "vue"
import type { PropType, VNodeChild } from "vue"
import { resolveDiagramRulerTicks } from "@affino/diagram-core"
import type { DiagramRulerUnit, DiagramViewport } from "@affino/diagram-core"

/** Screen-space SVG ruler. Drag from the ruler into the canvas to emit a world-space persistent guide position. */
export const DiagramRuler = defineComponent({
  name: "DiagramRuler",
  props: {
    axis: { type: String as PropType<"x" | "y">, required: true },
    /** Guide axis (`x` is vertical, `y` is horizontal). Defaults to the legacy ruler axis. */
    guideAxis: { type: String as PropType<"x" | "y">, default: undefined },
    viewport: { type: Object as PropType<DiagramViewport>, required: true },
    unit: { type: String as PropType<DiagramRulerUnit>, default: "px" },
    origin: { type: Number, default: 0 },
    worldUnitsPerUnit: { type: Number, default: undefined },
    thickness: { type: Number, default: 28 },
    targetTickPx: { type: Number, default: 64 },
    labelEveryTick: { type: Boolean, default: false },
    minimumTickStep: { type: Number, default: 1 },
    label: { type: String, default: undefined },
  },
  emits: {
    "create-guide": (_axis: "x" | "y", _position: number) => true,
    "guide-preview": (_axis: "x" | "y", _position: number | null) => true,
    "cancel-guide": (_axis: "x" | "y") => true,
  },
  setup(props, { emit, attrs }) {
    const drag = ref<{ pointerId: number; position: number } | null>(null)
    const spanPx = computed(() => Math.max(0, (props.axis === "x" ? props.viewport.width : props.viewport.height) * props.viewport.zoom))
    const start = computed(() => props.axis === "x" ? props.viewport.x : props.viewport.y)
    const end = computed(() => start.value + spanPx.value / Math.max(props.viewport.zoom, 1e-12))
    const effectiveGuideAxis = computed(() => props.guideAxis ?? props.axis)
    const ticks = computed(() => resolveDiagramRulerTicks({ start: start.value, end: end.value, zoom: props.viewport.zoom, origin: props.origin, unit: props.unit, worldUnitsPerUnit: props.worldUnitsPerUnit, targetTickPx: props.targetTickPx, labelEveryTick: props.labelEveryTick, minimumTickStep: props.minimumTickStep }))
    const coordinate = (event: PointerEvent) => {
      const rect = (event.currentTarget as SVGSVGElement).getBoundingClientRect()
      const zoom = Math.max(props.viewport.zoom, 1e-12)
      const guideAxis = effectiveGuideAxis.value
      if (guideAxis === props.axis) {
        const pixel = props.axis === "x" ? event.clientX - rect.left : event.clientY - rect.top
        return start.value + pixel / zoom
      }
      // An orthogonal guide is positioned from the pointer's perpendicular
      // coordinate after crossing the ruler's thickness into the canvas.
      const pixel = guideAxis === "x"
        ? event.clientX - rect.left - props.thickness
        : event.clientY - rect.top - props.thickness
      const worldStart = guideAxis === "x" ? props.viewport.x : props.viewport.y
      return worldStart + pixel / zoom
    }
    const releaseCapture = (event: Event, pointerId: number) => {
      try { (event.currentTarget as SVGSVGElement).releasePointerCapture?.(pointerId) } catch { /* Capture can already be released by the browser. */ }
    }
    const cancelDrag = (event: Event, pointerId = (event as PointerEvent).pointerId) => {
      if (!drag.value || drag.value.pointerId !== pointerId) return
      drag.value = null
      emit("guide-preview", effectiveGuideAxis.value, null)
      emit("cancel-guide", effectiveGuideAxis.value)
      releaseCapture(event, pointerId)
    }
    const onPointerdown = (event: PointerEvent) => {
      if (event.button !== 0) return
      event.preventDefault()
      const ruler = event.currentTarget as SVGSVGElement
      ruler.focus?.()
      ruler.setPointerCapture?.(event.pointerId)
      const position = coordinate(event)
      if (!Number.isFinite(position)) { releaseCapture(event, event.pointerId); return }
      drag.value = { pointerId: event.pointerId, position }
      emit("guide-preview", effectiveGuideAxis.value, position)
    }
    const onPointermove = (event: PointerEvent) => {
      if (drag.value?.pointerId !== event.pointerId) return
      const position = coordinate(event)
      if (!Number.isFinite(position)) return
      drag.value = { ...drag.value, position }
      emit("guide-preview", effectiveGuideAxis.value, position)
    }
    const onPointerup = (event: PointerEvent) => {
      if (drag.value?.pointerId !== event.pointerId) return
      const position = coordinate(event)
      if (!Number.isFinite(position)) { cancelDrag(event); return }
      const pointerId = drag.value.pointerId
      drag.value = { ...drag.value, position }
      emit("guide-preview", effectiveGuideAxis.value, position)
      drag.value = null
      emit("create-guide", effectiveGuideAxis.value, position)
      emit("guide-preview", effectiveGuideAxis.value, null)
      releaseCapture(event, pointerId)
    }
    const onPointercancel = (event: PointerEvent) => cancelDrag(event)
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !drag.value) return
      event.preventDefault()
      event.stopPropagation()
      cancelDrag(event, drag.value.pointerId)
    }
    return () => {
      const horizontal = props.axis === "x"
      const width = horizontal ? spanPx.value : props.thickness
      const height = horizontal ? props.thickness : spanPx.value
      const children: VNodeChild[] = [h("rect", { x: 0, y: 0, width, height, fill: "var(--affino-diagram-ruler-background, #f4f5f3)", stroke: "var(--affino-diagram-ruler-border, #aeb8b1)" })]
      for (const tick of ticks.value) {
        const offset = (tick.world - start.value) * props.viewport.zoom
        const length = tick.major ? props.thickness * 0.55 : props.thickness * 0.3
        if (horizontal) {
          children.push(h("line", { x1: offset, x2: offset, y1: props.thickness, y2: props.thickness - length, stroke: "currentColor", "pointer-events": "none" }))
          if (tick.label) children.push(h("text", { x: offset + 2, y: 11, "font-size": 9, fill: "currentColor", "pointer-events": "none" }, tick.label))
        } else {
          children.push(h("line", { x1: props.thickness, x2: props.thickness - length, y1: offset, y2: offset, stroke: "currentColor", "pointer-events": "none" }))
          if (tick.label) children.push(h("text", { x: props.thickness - 3, y: offset - 2, "font-size": 9, "text-anchor": "end", fill: "currentColor", "pointer-events": "none" }, tick.label))
        }
      }
      if (props.label) children.push(h("text", { x: horizontal ? width - 4 : props.thickness / 2, y: horizontal ? props.thickness - 2 : 10, "font-size": 8, "text-anchor": "end", fill: "currentColor", "pointer-events": "none" }, props.label))
      if (drag.value !== null && effectiveGuideAxis.value === props.axis) {
        const offset = (drag.value.position - start.value) * props.viewport.zoom
        children.push(horizontal
          ? h("line", { x1: offset, x2: offset, y1: 0, y2: props.thickness, stroke: "var(--affino-diagram-guide, #d13c2f)", "stroke-width": 2, "pointer-events": "none" })
          : h("line", { x1: 0, x2: props.thickness, y1: offset, y2: offset, stroke: "var(--affino-diagram-guide, #d13c2f)", "stroke-width": 2, "pointer-events": "none" }))
      }
      return h("svg", { ...attrs, class: ["affino-diagram-ruler", attrs.class], role: "img", tabindex: 0, "aria-label": props.label ?? `${horizontal ? "Horizontal" : "Vertical"} ruler in ${props.unit}`, "data-diagram-ruler": props.axis, "data-guide-axis": effectiveGuideAxis.value, "data-unit": props.unit, width, height, viewBox: `0 0 ${width} ${height}`, style: { display: "block", touchAction: "none", userSelect: "none", ...attrs.style as object }, onPointerdown, onPointermove, onPointerup, onPointercancel, onKeydown }, children)
    }
  },
})

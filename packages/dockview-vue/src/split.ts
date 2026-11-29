import { computed, defineComponent, h, onBeforeUnmount, onMounted, ref, shallowRef, watch, type PropType, type VNode } from "vue"
import { createDockviewEngine, type DockAxis, type DockCommandResult, type DockLayout, type DockPanelDefinition, type DockResizeCandidate, type DockSizeSpec, type DockSnapshot, type DockSplitNode } from "@affino/dockview-core"

export type SplitPaneDescriptor = Readonly<{
  id: string
  /** Fixed value is preferred pixels; flex value is a relative weight. */
  size?: DockSizeSpec
  content?: VNode
  constraints?: Pick<DockPanelDefinition, "minWidth" | "minHeight" | "maxWidth" | "maxHeight" | "collapsible" | "maximizable">
}>
type Gesture = { pointerId: number; index: number; startCoordinate: number; startSize: number; candidate: DockResizeCandidate | null; target: HTMLElement; originalUserSelect: string }

export const AffinoSplitPane = defineComponent({
  name: "AffinoSplitPane",
  props: { id: { type: String, required: true }, size: { type: Object as PropType<DockSizeSpec>, default: undefined }, minWidth: Number, minHeight: Number, maxWidth: Number, maxHeight: Number, collapsible: { type: Boolean, default: undefined }, maximizable: { type: Boolean, default: undefined } },
  setup(_, { slots }) { return () => h("div", { class: "affino-split-pane-content" }, slots.default?.()) },
})

export const AffinoSplitView = defineComponent({
  name: "AffinoSplitView",
  props: { axis: { type: String as PropType<DockAxis>, default: "x" }, panes: { type: Array as PropType<readonly SplitPaneDescriptor[]>, default: () => [] }, splitterSize: { type: Number, default: 5 }, splitterHitSize: { type: Number, default: 16 }, splitId: { type: String, default: "split-root" } },
  emits: ["layout-change"],
  setup(props, { slots, emit, expose }) {
    const panes = (): readonly SplitPaneDescriptor[] => props.panes.length ? props.panes : (slots.default?.() ?? []).map((vnode, index) => ({ id: String(vnode.props?.id ?? index), size: vnode.props?.size as DockSizeSpec | undefined, content: vnode, constraints: { minWidth: vnode.props?.minWidth as number | undefined, minHeight: vnode.props?.minHeight as number | undefined, maxWidth: vnode.props?.maxWidth as number | undefined, maxHeight: vnode.props?.maxHeight as number | undefined, collapsible: vnode.props?.collapsible as boolean | undefined, maximizable: vnode.props?.maximizable as boolean | undefined } }))
    const makeLayout = (): DockLayout => {
      const entries = panes()
      const groups = entries.map(pane => ({ id: `${props.splitId}-group-${pane.id}`, type: "tabs" as const, panelIds: [pane.id], activePanelId: pane.id }))
      const root = groups.length === 0 ? null : groups.length === 1 ? groups[0]! : ({ id: props.splitId, type: "split" as const, axis: props.axis, children: groups, sizes: entries.map(pane => pane.size ?? { mode: "flex" as const, value: 1 }) } satisfies DockSplitNode)
      return { version: 1, root }
    }
    const panelDefinitions = (): DockPanelDefinition[] => panes().map(pane => ({ id: pane.id, ...pane.constraints }))
    const engine = createDockviewEngine({ layout: makeLayout(), panels: panelDefinitions() })
    const snapshot = shallowRef<DockSnapshot>(engine.getSnapshot())
    const subscription = engine.subscribe(value => { snapshot.value = value })
    const root = shallowRef<HTMLElement | null>(null)
    const measured = shallowRef({ width: 0, height: 0 })
    const preview = shallowRef<DockResizeCandidate | null>(null)
    const isResizing = ref(false)
    let observer: ResizeObserver | undefined
    let gesture: Gesture | null = null
    const resolved = computed(() => { void snapshot.value; return preview.value?.resolved ?? engine.getResolvedLayout({ x: 0, y: 0, ...measured.value }, props.splitterSize) })
    const measure = () => {
      if (!root.value) return
      const rect = root.value.getBoundingClientRect()
      const next = { width: rect.width, height: rect.height }
      if (next.width !== measured.value.width || next.height !== measured.value.height) measured.value = next
    }
    const splitNode = (): DockSplitNode | null => {
      const node = snapshot.value.layout.root
      return node?.type === "split" ? node : null
    }
    const childrenResolved = () => {
      const node = resolved.value[0]
      return node?.type === "split" ? node.children ?? [] : node ? [node] : []
    }
    const cancelGesture = () => {
      if (!gesture) return
      if (typeof window !== "undefined") window.removeEventListener("keydown", cancelOnEscape)
      try { if (gesture.target.hasPointerCapture(gesture.pointerId)) gesture.target.releasePointerCapture(gesture.pointerId) } catch { /* capture may already be released */ }
      if (typeof document !== "undefined") document.body.style.userSelect = gesture.originalUserSelect
      gesture = null
      isResizing.value = false
      preview.value = null
    }
    const commit = (candidate: DockResizeCandidate | null) => {
      cancelGesture()
      if (!candidate) return { status: "unchanged" } satisfies DockCommandResult
      const result = engine.commitResizeCandidate(candidate)
      if (result.status === "committed") emit("layout-change", engine.getSnapshot().layout)
      return result
    }
    const startResize = (event: PointerEvent, index: number) => {
      if (event.button !== 0 || !root.value || !splitNode()) return
      const split = splitNode()!
      if (split.sizes[index]?.resizable === false || split.sizes[index + 1]?.resizable === false) return
      const resolvedChildren = childrenResolved()
      const child = resolvedChildren[index]
      if (!child) return
      event.preventDefault()
      const target = event.currentTarget as HTMLElement
      try { target.setPointerCapture(event.pointerId) } catch { /* document-level fallback is unnecessary when capture is unavailable */ }
      target.focus({ preventScroll: true })
      const coordinate = props.axis === "x" ? event.clientX : event.clientY
      const startSize = props.axis === "x" ? child.rect.width : child.rect.height
      gesture = { pointerId: event.pointerId, index, startCoordinate: coordinate, startSize, candidate: null, target, originalUserSelect: typeof document === "undefined" ? "" : document.body.style.userSelect }
      isResizing.value = true
      if (typeof window !== "undefined") window.addEventListener("keydown", cancelOnEscape)
      if (typeof document !== "undefined") document.body.style.userSelect = "none"
    }
    const moveResize = (event: PointerEvent) => {
      if (!gesture || event.pointerId !== gesture.pointerId) return
      const coordinate = props.axis === "x" ? event.clientX : event.clientY
      const candidate = engine.getResizeCandidate(props.splitId, gesture.index, gesture.startSize + coordinate - gesture.startCoordinate, { x: 0, y: 0, ...measured.value }, props.splitterSize, { mode: "cascade" })
      if (candidate.command.status !== "rejected") { gesture.candidate = candidate; preview.value = candidate }
    }
    const endResize = (event: PointerEvent) => { if (gesture?.pointerId === event.pointerId) commit(gesture.candidate) }
    const cancelOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape" && gesture) { event.preventDefault(); cancelGesture() } }
    const stopInvalidationWatch = watch(snapshot, () => { if (gesture) cancelGesture() }, { flush: "sync" })
    const keyResize = (event: KeyboardEvent, index: number) => {
      const positive = props.axis === "x" ? event.key === "ArrowRight" : event.key === "ArrowDown"
      const negative = props.axis === "x" ? event.key === "ArrowLeft" : event.key === "ArrowUp"
      if (!positive && !negative) return
      const split = splitNode(), child = childrenResolved()[index]
      if (!split || !child || split.sizes[index]?.resizable === false || split.sizes[index + 1]?.resizable === false) return
      event.preventDefault()
      const delta = (event.shiftKey ? 50 : 10) * (positive ? 1 : -1)
      const current = props.axis === "x" ? child.rect.width : child.rect.height
      const candidate = engine.getResizeCandidate(props.splitId, index, current + delta, { x: 0, y: 0, ...measured.value }, props.splitterSize, { mode: "cascade" })
      const result = engine.commitResizeCandidate(candidate)
      if (result.status === "committed") emit("layout-change", engine.getSnapshot().layout)
    }
    onMounted(() => {
      measure()
      if (typeof ResizeObserver !== "undefined" && root.value) { observer = new ResizeObserver(measure); observer.observe(root.value) }
      else if (typeof window !== "undefined") window.addEventListener("resize", measure)
    })
    onBeforeUnmount(() => {
      cancelGesture(); stopInvalidationWatch(); observer?.disconnect(); subscription.unsubscribe(); engine.dispose()
      if (typeof window !== "undefined") window.removeEventListener("resize", measure)
    })
    const setPreferredSize = (childIndex: number, size: DockSizeSpec) => { const result = engine.dispatch({ type: "setPreferredSize", splitId: props.splitId, childIndex, size }); if (result.status === "committed") emit("layout-change", engine.getSnapshot().layout); return result }
    const resizeChild = (childIndex: number, size: number) => {
      const candidate = engine.getResizeCandidate(props.splitId, childIndex, size, { x: 0, y: 0, ...measured.value }, props.splitterSize, { mode: "cascade" })
      const result = engine.commitResizeCandidate(candidate)
      if (result.status === "committed") emit("layout-change", engine.getSnapshot().layout)
      return result
    }
    const equalize = () => { const result = engine.dispatch({ type: "equalizeSplit", splitId: props.splitId }); if (result.status === "committed") emit("layout-change", engine.getSnapshot().layout); return result }
    const reset = () => { const result = engine.dispatch({ type: "resetSplit", splitId: props.splitId }); if (result.status === "committed") emit("layout-change", engine.getSnapshot().layout); return result }
    expose({ engine, setPreferredSize, resizeChild, equalize, reset })
    return () => {
      const entries = panes(), split = splitNode(), childRects = childrenResolved()
      const nodes: VNode[] = []
      entries.forEach((pane, index) => {
        if (index) {
          const disabled = !split || split.sizes[index - 1]?.resizable === false || split.sizes[index]?.resizable === false
          const previousSize = props.axis === "x" ? childRects[index - 1]?.rect.width ?? 0 : childRects[index - 1]?.rect.height ?? 0
          const currentSpec = split?.sizes[index - 1]
          const childConstraints = childRects[index - 1]?.constraints
          const minimum = Math.max(currentSpec?.min ?? 0, childConstraints?.minimum ?? 0)
          const maximum = Math.min(currentSpec?.max ?? Infinity, childConstraints?.maximum ?? Infinity)
          nodes.push(h("div", { class: ["affino-split-handle", `is-${props.axis}`, { "is-disabled": disabled, "is-active": isResizing.value }], role: "separator", tabindex: disabled ? -1 : 0, "aria-orientation": props.axis === "x" ? "vertical" : "horizontal", "aria-disabled": String(disabled), "aria-valuenow": Math.round(previousSize), "aria-valuemin": minimum, "aria-valuemax": Number.isFinite(maximum) ? maximum : undefined, "data-splitter-index": index - 1, style: { "--affino-splitter-hit-size": `${Math.max(props.splitterHitSize, props.splitterSize)}px` }, onPointerdown: (event: PointerEvent) => startResize(event, index - 1), onPointermove: moveResize, onPointerup: endResize, onPointercancel: (event: PointerEvent) => { if (gesture?.pointerId === event.pointerId) cancelGesture() }, onKeydown: (event: KeyboardEvent) => { if (event.key === "Escape" && gesture) { event.preventDefault(); cancelGesture() } else keyResize(event, index - 1) } }))
        }
        const resolvedSize = props.axis === "x" ? childRects[index]?.rect.width : childRects[index]?.rect.height
        const spec = split?.sizes[index] ?? pane.size
        const fallback = spec?.mode === "fixed" ? `0 0 ${spec.value}px` : `${spec?.value ?? 1} 1 0px`
        nodes.push(h("div", { key: pane.id, id: `${props.splitId}-pane-${pane.id}`, class: ["affino-split-pane", { "is-collapsed": childRects[index]?.collapsed }], "data-pane-id": pane.id, "data-collapsed": String(!!childRects[index]?.collapsed), style: { flex: resolvedSize !== undefined && measured.value.width + measured.value.height > 0 ? `0 0 ${resolvedSize}px` : fallback, minWidth: "0", minHeight: "0", overflow: childRects[index]?.collapsed ? "hidden" : undefined } }, pane.content ?? slots.default?.({ pane, index })?.[index]))
      })
      return h("div", { ref: root, class: ["affino-split-view", `is-${props.axis}`, { "is-resizing": isResizing.value }], style: { "--affino-splitter-size": `${props.splitterSize}px` }, "data-affino-split-axis": props.axis }, nodes)
    }
  },
})

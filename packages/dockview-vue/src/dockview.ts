import { computed, defineComponent, h, markRaw, nextTick, onBeforeUnmount, onMounted, shallowRef, toRaw, watch, type Component, type PropType, type SlotsType, type VNode } from "vue"
import type { DockCandidate, DockCommand, DockPosition, DockResolvedNode, DockResizeCandidate, DockSplitNode, DockviewEngine } from "@affino/dockview-core"

export type DockviewPanelComponents = Readonly<Record<string, Component>>
export type DockviewRenderPolicy = "eager" | "lazy" | "active-only"
export type DockviewBeforeClose = (panelId: string) => boolean | Promise<boolean>
export type DockviewHeaderActions = Readonly<{ groupId: string; collapsed: boolean; maximized: boolean; canCollapse: boolean; canMaximize: boolean; collapse(size?: number): void; expand(): void; maximize(): void; restore(): void }>
export type DockviewHeaderTabBindings = Readonly<{
  type: "button"
  role: "tab"
  tabindex: number
  "aria-selected": "true" | "false"
  "aria-disabled"?: "true"
  "aria-label": string
  "aria-controls": string
  "data-panel-id": string
  "data-dock-tab": string
  class: Readonly<Record<string, boolean>>
  onPointerdown(event: PointerEvent): void
  onClick(event: MouseEvent): void
  onKeydown(event: KeyboardEvent): void
}>
export type DockviewHeaderTab = Readonly<{
  panelId: string
  title: string
  active: boolean
  dirty: boolean
  disabled: boolean
  closable: boolean
  icon?: string
  accessibleLabel: string
  bindings: DockviewHeaderTabBindings
  activate(event?: MouseEvent): void
  close(): void
}>
export type DockviewGroupHeaderProps = Readonly<{
  groupId: string
  panelIds: readonly string[]
  activePanelId: string | null
  actions: DockviewHeaderActions
  tabs: readonly DockviewHeaderTab[]
  tablistProps: Readonly<{ role: "tablist"; "aria-orientation": "horizontal"; "aria-label": string; "data-dock-position": "center"; "data-dock-target": string }>
}>
type GroupView = { id: string; panelIds: readonly string[]; active: string | null; showHeader?: boolean }
type DragState = { panelId: string; sourceGroupId: string; pointerId: number; startX: number; startY: number; clientX: number; clientY: number; rootX: number; rootY: number; active: boolean; targetGroupId: string | null; position: DockPosition | null; insertionIndex?: number; candidate: DockCandidate | null; options?: Readonly<Record<DockPosition, DockCandidate>>; origin: HTMLElement; originalUserSelect: string }
type SplitDrag = { split: DockSplitNode; childIndex: number; pointerId: number; startCoordinate: number; startSize: number; candidate: DockResizeCandidate | null; origin: HTMLElement; originalUserSelect: string }
const positions: readonly DockPosition[] = ["center", "left", "right", "top", "bottom"]

export const AffinoDockview = defineComponent({
  name: "AffinoDockview",
  slots: Object as SlotsType<{ headerActions?: (actions: DockviewHeaderActions) => VNode[]; groupHeader?: (header: DockviewGroupHeaderProps) => VNode[] }>,
  props: {
    engine: { type: Object as PropType<DockviewEngine>, required: true },
    panels: { type: Object as PropType<DockviewPanelComponents>, required: true },
    workspaceId: { type: String, default: "dockview" },
    splitterSize: { type: Number, default: 5 },
    collapsedSize: { type: Number, default: 28 },
    dragThreshold: { type: Number, default: 5 },
    showGroupHeaders: { type: Boolean, default: true },
    renderPolicies: { type: Object as PropType<Readonly<Record<string, DockviewRenderPolicy>>>, default: () => ({}) },
    beforeClose: { type: Function as PropType<DockviewBeforeClose>, default: undefined },
  },
  emits: ["layout-change", "dock-rejected", "close-request"],
  setup(props, { emit, expose, slots }) {
    const snapshot = shallowRef(props.engine.getSnapshot())
    const subscription = props.engine.subscribe(value => { snapshot.value = value })
    const root = shallowRef<HTMLElement | null>(null)
    const measured = shallowRef({ width: 0, height: 0 })
    const drag = shallowRef<DragState | null>(null)
    const resizeCandidate = shallowRef<DockResizeCandidate | null>(null)
    const resizeDrag = shallowRef<SplitDrag | null>(null)
    let observer: ResizeObserver | undefined
    let suppressClickPanel: string | null = null
    const mountedPanels = new Set<string>()
    const closeRequests = new Map<string, number>()
    let closeRequestId = 0
    let isDisposed = false
    const groupsFor = (rootNode: typeof snapshot.value.layout.root): GroupView[] => {
      const groups: GroupView[] = []
      const walk = (node: typeof snapshot.value.layout.root) => { if (!node) return; if (node.type === "tabs") groups.push({ id: node.id, panelIds: node.panelIds, active: node.activePanelId, showHeader: node.showHeader }); else node.children.forEach(walk) }
      walk(rootNode)
      return groups
    }
    const preview = computed(() => {
      const current = drag.value, candidate = current?.candidate
      if (!candidate || candidate.result.status !== "committed") return null
      if (candidate.command.position === "center") return null
      return candidate
    })
    // Keep committed DOM as the hit-test surface while dragging. The candidate's resolved
    // geometry is shown only as an overlay, so it cannot move docking zones under the pointer.
    const renderLayout = computed(() => snapshot.value.layout)
    const groups = computed(() => groupsFor(renderLayout.value.root))
    const rects = computed(() => { snapshot.value; return resizeCandidate.value?.resolved ?? props.engine.getResolvedLayout({ x: 0, y: 0, ...measured.value }, props.splitterSize) })
    const resolvedById = (id: string, nodes: readonly DockResolvedNode[] = rects.value): DockResolvedNode | null => {
      for (const node of nodes) { if (node.id === id) return node; if (node.children) { const found = resolvedById(id, node.children); if (found) return found } }
      return null
    }
    const applyRects = () => {
      if (!root.value) return
      const resolved = resizeCandidate.value?.resolved ?? props.engine.getResolvedLayout({ x: 0, y: 0, ...measured.value }, props.splitterSize)
      const headerVisibility = new Map(groups.value.map(group => [group.id, group.showHeader ?? props.showGroupHeaders]))
      const visit = (nodes: readonly DockResolvedNode[]) => nodes.forEach(node => {
        const element = Array.from(root.value?.querySelectorAll<HTMLElement>("[data-group-id]") ?? []).find(candidate => candidate.dataset.groupId === node.id)
        if (element) Object.assign(element.style, { left: `${node.rect.x}px`, top: `${node.rect.y}px`, width: `${node.rect.width}px`, height: `${node.rect.height}px`, display: node.visible === false ? "none" : "" })
        const headerHeight = headerVisibility.get(node.id) ? 30 : 0
        root.value?.querySelectorAll<HTMLElement>("[data-panel-group]").forEach(host => { if (host.dataset.panelGroup === node.id) Object.assign(host.style, { left: `${node.rect.x}px`, top: `${node.rect.y + headerHeight}px`, width: `${node.rect.width}px`, height: `${Math.max(0, node.rect.height - headerHeight)}px`, display: node.visible === false || node.collapsed ? "none" : host.dataset.panelActive === "true" ? "block" : "none" }) })
        if (node.children) visit(node.children)
      })
      visit(resolved)
    }
    const measure = () => {
      const rect = root.value?.getBoundingClientRect()
      if (!rect) return
      if (measured.value.width !== rect.width || measured.value.height !== rect.height) measured.value = { width: rect.width, height: rect.height }
      applyRects()
    }
    const finish = (commit: boolean) => {
      const current = drag.value
      if (!current) return
      window.removeEventListener("pointermove", onWindowPointerMove, true)
      window.removeEventListener("pointerup", onWindowPointerUp, true)
      window.removeEventListener("pointercancel", onWindowPointerCancel, true)
      window.removeEventListener("keydown", onWindowKeydown, true)
      document.body.style.userSelect = current.originalUserSelect
      try { if (current.origin.hasPointerCapture(current.pointerId)) current.origin.releasePointerCapture(current.pointerId) } catch { /* capture can be released when the browser removes the tab */ }
      drag.value = null
      applyRects()
      if (current.active) {
        suppressClickPanel = current.panelId
        window.setTimeout(() => { if (suppressClickPanel === current.panelId) suppressClickPanel = null }, 250)
      }
      if (!commit || !current.active || !current.candidate || !current.targetGroupId || !current.position) return
      const result = props.engine.commitDockCandidate(current.candidate)
      if (result.status === "committed") {
        void nextTick(() => root.value?.querySelector<HTMLElement>(`[data-panel-id="${escapeId(current.panelId)}"][role="tab"]`)?.focus())
      } else if (result.status === "rejected") emit("dock-rejected", { panelId: current.panelId, targetGroupId: current.targetGroupId, position: current.position, reason: result.reason })
    }
    const cancel = () => finish(false)
    const finishResize = (commit: boolean) => {
      const current = resizeDrag.value
      if (!current) return
      window.removeEventListener("keydown", onResizeEscape, true)
      document.body.style.userSelect = current.originalUserSelect
      try { if (current.origin.hasPointerCapture(current.pointerId)) current.origin.releasePointerCapture(current.pointerId) } catch { /* pointer capture may already be released */ }
      resizeDrag.value = null
      resizeCandidate.value = null
      if (commit && current.candidate?.command.status === "committed") props.engine.commitResizeCandidate(current.candidate)
    }
    const onResizeEscape = (event: KeyboardEvent) => { if (event.key === "Escape" && resizeDrag.value) { event.preventDefault(); finishResize(false) } }
    const startSplitResize = (split: DockSplitNode, childIndex: number, event: PointerEvent) => {
      if (event.button !== 0 || drag.value?.active || resizeDrag.value || split.sizes[childIndex]?.resizable === false || split.sizes[childIndex + 1]?.resizable === false) return
      const target = resolvedById(split.id)
      const child = target?.children?.[childIndex]
      if (!child) return
      const origin = event.currentTarget as HTMLElement
      try { origin.setPointerCapture(event.pointerId) } catch { /* events also bubble through the workspace root */ }
      origin.focus({ preventScroll: true })
      const startCoordinate = split.axis === "x" ? event.clientX : event.clientY
      const startSize = split.axis === "x" ? child.rect.width : child.rect.height
      resizeDrag.value = { split, childIndex, pointerId: event.pointerId, startCoordinate, startSize, candidate: null, origin, originalUserSelect: document.body.style.userSelect }
      window.addEventListener("keydown", onResizeEscape, true)
      document.body.style.userSelect = "none"
      event.preventDefault()
    }
    const moveSplitResize = (event: PointerEvent) => {
      const current = resizeDrag.value
      if (!current || current.pointerId !== event.pointerId) return
      const coordinate = current.split.axis === "x" ? event.clientX : event.clientY
      const candidate = props.engine.getResizeCandidate(current.split.id, current.childIndex, current.startSize + coordinate - current.startCoordinate, { x: 0, y: 0, ...measured.value }, props.splitterSize, { mode: "cascade" })
      if (candidate.command.status !== "rejected") { current.candidate = candidate; resizeCandidate.value = candidate }
      event.preventDefault()
    }
    const endSplitResize = (event: PointerEvent) => { if (resizeDrag.value?.pointerId === event.pointerId) finishResize(true) }
    const keySplitResize = (split: DockSplitNode, childIndex: number, event: KeyboardEvent) => {
      const positive = split.axis === "x" ? event.key === "ArrowRight" : event.key === "ArrowDown"
      const negative = split.axis === "x" ? event.key === "ArrowLeft" : event.key === "ArrowUp"
      if (!positive && !negative) return
      event.preventDefault()
      const resolved = resolvedById(split.id), child = resolved?.children?.[childIndex]
      if (!child) return
      const currentSize = split.axis === "x" ? child.rect.width : child.rect.height
      const size = currentSize + (event.shiftKey ? 50 : 10) * (positive ? 1 : -1)
      const candidate = props.engine.getResizeCandidate(split.id, childIndex, size, { x: 0, y: 0, ...measured.value }, props.splitterSize, { mode: "cascade" })
      if (candidate.command.status === "committed") props.engine.commitResizeCandidate(candidate)
    }
    const updateCandidate = (event: PointerEvent) => {
      const current = drag.value
      if (!current?.active || !root.value) return
      const hits = (typeof document.elementsFromPoint === "function" ? document.elementsFromPoint(event.clientX, event.clientY) : [document.elementFromPoint?.(event.clientX, event.clientY)].filter(Boolean)) as HTMLElement[]
      const inWorkspace = (element: HTMLElement) => root.value!.contains(element) && element.closest<HTMLElement>(".affino-dockview") === root.value
      const hit = hits[0] ?? null
      const hoveredTab = hit?.closest<HTMLElement>("[data-dock-tab]")
      const tabList = hoveredTab && inWorkspace(hoveredTab) ? hoveredTab.closest<HTMLElement>("[role=tablist][data-dock-position][data-dock-target]") : null
      const hitZone = hits.find(element => element.matches(".affino-dock-zone[data-dock-position][data-dock-target]") && inWorkspace(element))
      const zone = tabList ?? hitZone
      if (!zone) { drag.value = { ...current, clientX: event.clientX, clientY: event.clientY, targetGroupId: null, position: null, insertionIndex: undefined, candidate: null, options: undefined }; applyRects(); return }
      const targetGroupId = zone.dataset.dockTarget!, position = zone.dataset.dockPosition as DockPosition
      const targetGroup = groupsFor(snapshot.value.layout.root).find(group => group.id === targetGroupId)
      let insertionIndex: number | undefined = position === "center" && targetGroup ? targetGroup.panelIds.length : undefined
      if (position === "center") {
        if (hoveredTab && targetGroup) {
          const box = hoveredTab.getBoundingClientRect()
          const before = event.clientX < box.left + box.width / 2
          const tabId = hoveredTab.dataset.dockTab
          const tabIndex = targetGroup.panelIds.indexOf(tabId!)
          insertionIndex = tabIndex < 0 ? targetGroup.panelIds.length : tabIndex + (before ? 0 : 1)
          if (targetGroupId === current.sourceGroupId) {
            const sourceIndex = targetGroup.panelIds.indexOf(current.panelId)
            if (sourceIndex >= 0 && sourceIndex < insertionIndex) insertionIndex--
          }
        }
      }
      const command: Extract<DockCommand, { type: "dockPanel" }> = { type: "dockPanel", panelId: current.panelId, targetGroupId, position, ...(insertionIndex === undefined ? {} : { insertionIndex }) }
      const candidate = props.engine.getDockCandidate(command, { x: 0, y: 0, ...measured.value }, props.splitterSize)
      const options = current.targetGroupId === targetGroupId && current.options ? current.options : Object.freeze(Object.fromEntries(positions.map(optionPosition => {
        const optionCommand: Extract<DockCommand, { type: "dockPanel" }> = { type: "dockPanel", panelId: current.panelId, targetGroupId, position: optionPosition, ...(optionPosition === "center" && insertionIndex !== undefined ? { insertionIndex } : {}) }
        return [optionPosition, props.engine.getDockCandidate(optionCommand, { x: 0, y: 0, ...measured.value }, props.splitterSize)]
      })) as Record<DockPosition, DockCandidate>)
      drag.value = { ...current, clientX: event.clientX, clientY: event.clientY, targetGroupId, position, insertionIndex, candidate, options }
      applyRects()
    }
    function onWindowPointerMove(event: PointerEvent) {
      const current = drag.value
      if (!current || current.pointerId !== event.pointerId) return
      if (!current.active) {
        const distance = Math.hypot(event.clientX - current.startX, event.clientY - current.startY)
        if (distance < props.dragThreshold) return
        if (props.engine.getPanelDefinition(current.panelId)?.movable === false) { cancel(); return }
        drag.value = { ...current, active: true, clientX: event.clientX, clientY: event.clientY }
        document.body.style.userSelect = "none"
      }
      event.preventDefault()
      updateCandidate(event)
    }
    function onWindowPointerUp(event: PointerEvent) { if (drag.value?.pointerId === event.pointerId) finish(true) }
    function onWindowPointerCancel(event: PointerEvent) { if (drag.value?.pointerId === event.pointerId) cancel() }
    function onWindowKeydown(event: KeyboardEvent) { if (event.key === "Escape" && drag.value?.active) { event.preventDefault(); event.stopPropagation(); cancel() } }
    const startPointer = (panelId: string, groupId: string, event: PointerEvent) => {
      if (event.button !== 0 || (event.target as HTMLElement).closest("button[data-dock-close]")) return
      suppressClickPanel = null
      if (drag.value) cancel()
      const origin = event.currentTarget as HTMLElement
      try { origin.setPointerCapture(event.pointerId) } catch { /* window listeners still follow the pointer within this document */ }
      const rootRect = root.value?.getBoundingClientRect()
      drag.value = { panelId, sourceGroupId: groupId, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, clientX: event.clientX, clientY: event.clientY, rootX: rootRect?.left ?? 0, rootY: rootRect?.top ?? 0, active: false, targetGroupId: null, position: null, candidate: null, origin, originalUserSelect: document.body.style.userSelect }
      window.addEventListener("pointermove", onWindowPointerMove, true)
      window.addEventListener("pointerup", onWindowPointerUp, true)
      window.addEventListener("pointercancel", onWindowPointerCancel, true)
      window.addEventListener("keydown", onWindowKeydown, true)
    }
    const activateTab = (panelId: string, event: MouseEvent) => {
      if (suppressClickPanel === panelId) { suppressClickPanel = null; event.preventDefault(); return }
      props.engine.dispatch({ type: "activatePanel", panelId })
    }
    const closeTab = async (panelId: string) => {
      if (closeRequests.has(panelId) || props.engine.getPanelDefinition(panelId)?.closable === false) return
      const token = ++closeRequestId
      closeRequests.set(panelId, token)
      emit("close-request", panelId)
      let allowed = true
      try { if (props.beforeClose) allowed = await props.beforeClose(panelId) }
      catch { allowed = false }
      if (closeRequests.get(panelId) !== token || isDisposed) return
      closeRequests.delete(panelId)
      if (!allowed || !props.engine.getPanelLocation(panelId)) return
      const groupId = props.engine.getPanelLocation(panelId)
      if (props.engine.dispatch({ type: "closePanel", panelId }).status !== "committed") return
      void nextTick(() => {
        const replacement = groupId ? root.value?.querySelector<HTMLElement>(`[data-group-id="${escapeId(groupId)}"] [role="tab"]`) : null
        ;(replacement ?? root.value)?.focus?.()
      })
    }
    const keyTab = (group: GroupView, panelId: string, event: KeyboardEvent) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
      event.preventDefault()
      const enabledIds = group.panelIds.filter(id => !props.engine.getPanelDefinition(id)?.disabled)
      if (!enabledIds.length) return
      const old = enabledIds.indexOf(panelId)
      const index = event.key === "Home" ? 0 : event.key === "End" ? enabledIds.length - 1 : (Math.max(0, old) + (event.key === "ArrowRight" ? 1 : enabledIds.length - 1)) % enabledIds.length
      const nextId = enabledIds[index]!
      props.engine.dispatch({ type: "activatePanel", panelId: nextId })
      void nextTick(() => { const element = root.value?.querySelector<HTMLElement>(`[data-panel-id="${escapeId(nextId)}"][role="tab"]`); element?.focus({ preventScroll: true }); element?.scrollIntoView?.({ block: "nearest", inline: "nearest" }) })
    }
    let lastLayout = snapshot.value.layout
    const stopInvalidationWatch = watch(snapshot, next => {
      if (next.layout !== lastLayout) { lastLayout = next.layout; emit("layout-change", next.layout) }
      const openIds = new Set(groupsFor(next.layout.root).flatMap(group => [...group.panelIds]))
      for (const panelId of mountedPanels) if (!openIds.has(panelId)) mountedPanels.delete(panelId)
      for (const panelId of closeRequests.keys()) if (!props.engine.getPanelLocation(panelId)) closeRequests.delete(panelId)
      if (resizeDrag.value) finishResize(false)
      const current = drag.value
      if (!current) return
      const sourceExists = props.engine.getPanelLocation(current.panelId) !== null
      const targetExists = groupsFor(next.layout.root).some(group => group.id === current.targetGroupId)
      if (!sourceExists || current.targetGroupId && !targetExists) cancel()
      else if (current.active) cancel()
    }, { flush: "sync" })
    watch(preview, () => void nextTick(applyRects))
    watch([() => props.showGroupHeaders, groups], () => void nextTick(applyRects), { flush: "post" })
    onMounted(() => { measure(); if (typeof ResizeObserver !== "undefined" && root.value) { observer = new ResizeObserver(measure); observer.observe(root.value) } else window.addEventListener("resize", measure) })
    onBeforeUnmount(() => { isDisposed = true; closeRequests.clear(); cancel(); finishResize(false); stopInvalidationWatch(); observer?.disconnect(); subscription.unsubscribe(); window.removeEventListener("resize", measure) })
    expose({ engine: props.engine, cancelDock: cancel })
    return () => {
      // Registry metadata can change while the immutable layout reference stays stable.
      snapshot.value.panels
      const groupNodes: VNode[] = groups.value.map(group => {
        const view = resolvedById(group.id), state = snapshot.value
        const collapsed = !!state.collapsedRegions.find(region => region.nodeId === group.id)
        const maximized = state.maximizedGroupId === group.id
        const definitions = group.panelIds.map(id => props.engine.getPanelDefinition(id))
        const canCollapse = definitions.every(definition => definition?.collapsible !== false) && !!view && !collapsed
        const canMaximize = definitions.every(definition => definition?.maximizable !== false) && !!view && !collapsed
        const focusNextFrame = (selector: string) => { void nextTick(() => { void nextTick(() => root.value?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })) }) }
        const actions: DockviewHeaderActions = Object.freeze({ groupId: group.id, collapsed, maximized, canCollapse, canMaximize,
          collapse: (size = props.collapsedSize) => { if (props.engine.dispatch({ type: "collapseRegion", nodeId: group.id, size }).status === "committed") focusNextFrame(size > 0 ? `[data-group-id="${escapeId(group.id)}"] [aria-label="Expand region ${escapeId(group.id)}"]` : 'section[data-visible="true"]:not([data-collapsed="true"]) [data-panel-id][role=tab]') },
          expand: () => { if (props.engine.dispatch({ type: "expandRegion", nodeId: group.id }).status === "committed") focusNextFrame(`[data-panel-id="${escapeId(group.active ?? group.panelIds[0] ?? "")}"][role="tab"]`) },
          maximize: () => { if (props.engine.dispatch({ type: "maximizeGroup", groupId: group.id }).status === "committed") focusNextFrame('[aria-label="Restore workspace presentation"]') },
          restore: () => { if (props.engine.dispatch({ type: "restorePresentation" }).status === "committed") focusNextFrame(`[data-panel-id="${escapeId(group.active ?? group.panelIds[0] ?? "")}"][role="tab"]`) },
        })
        const fallbackActions = [collapsed ? h("button", { type: "button", title: `Expand region ${group.id}`, "aria-label": `Expand region ${group.id}`, onClick: actions.expand }, "›") : h("button", { type: "button", title: `Collapse region ${group.id}`, "aria-label": `Collapse region ${group.id}`, disabled: !canCollapse, onClick: () => actions.collapse() }, "−"), maximized ? h("button", { type: "button", title: "Restore workspace presentation", "aria-label": "Restore workspace presentation", onClick: actions.restore }, "↙") : h("button", { type: "button", title: `Maximize group ${group.id}`, "aria-label": `Maximize group ${group.id}`, disabled: !canMaximize, onClick: actions.maximize }, "□")]
        const zones = positions.map(position => h("div", { key: position, class: ["affino-dock-zone", `is-${position}`, { "is-active": drag.value?.targetGroupId === group.id && drag.value.position === position, "is-invalid": drag.value?.targetGroupId === group.id && drag.value.position === position && drag.value.candidate?.result.status === "rejected" }], "data-dock-position": position, "data-dock-target": group.id, "aria-hidden": "true" }))
        const dropIndicators = drag.value?.active && drag.value.targetGroupId === group.id ? h("div", { class: "affino-dock-drop-indicators", "aria-hidden": "true", "data-drop-indicators-for": group.id }, positions.map(position => {
          const option = drag.value?.options?.[position], available = option !== undefined && option.result.status !== "rejected"
          const glyph = position === "center" ? "+" : position === "left" ? "←" : position === "right" ? "→" : position === "top" ? "↑" : "↓"
          return h("span", { key: position, class: ["affino-dock-drop-indicator", `is-${position}`, { "is-active": drag.value?.position === position, "is-unavailable": !available }], "data-dock-position": position, "data-dock-available": String(available), "data-dock-reason": option?.result.reason }, glyph)
        })) : null
        const tabs = group.panelIds.map((id, tabIndex): DockviewHeaderTab => {
          const definition = props.engine.getPanelDefinition(id), title = definition?.title ?? id
          const insertion = drag.value?.targetGroupId === group.id && drag.value.position === "center" ? drag.value.insertionIndex : undefined
          const activate = (event?: MouseEvent) => { if (!definition?.disabled) { if (event) activateTab(id, event); else props.engine.dispatch({ type: "activatePanel", panelId: id }) } }
          const bindings: DockviewHeaderTabBindings = Object.freeze({ type: "button", role: "tab", tabindex: id === group.active ? 0 : -1, "aria-selected": id === group.active ? "true" : "false", ...(definition?.disabled ? { "aria-disabled": "true" as const } : {}), "aria-label": definition?.accessibleLabel ?? title, "aria-controls": `${props.workspaceId}-panel-${escapeId(id)}`, "data-panel-id": id, "data-dock-tab": id, class: Object.freeze({ "is-dirty": !!definition?.dirty, "is-drag-source": !!(drag.value?.active && drag.value.panelId === id), "is-insertion-before": !!(insertion === tabIndex), "is-insertion-after": !!(insertion === tabIndex + 1) }),
            onPointerdown: (event: PointerEvent) => startPointer(id, group.id, event), onClick: (event: MouseEvent) => activate(event), onKeydown: (event: KeyboardEvent) => keyTab(group, id, event) })
          return Object.freeze({ panelId: id, title, active: id === group.active, dirty: !!definition?.dirty, disabled: !!definition?.disabled, closable: definition?.closable !== false, ...(definition?.icon ? { icon: definition.icon } : {}), accessibleLabel: definition?.accessibleLabel ?? title, bindings, activate, close: () => { void closeTab(id) } })
        })
        const defaultTabs = tabs.map(tab => h("div", { key: tab.panelId, class: "affino-dock-tab-item" }, [h("button", { ...tab.bindings }, [tab.icon ? h("span", { class: "affino-dock-tab-icon", "aria-hidden": "true" }, tab.icon) : null, h("span", { class: "affino-dock-tab-label", title: tab.title }, tab.title), tab.dirty ? h("span", { class: "affino-dock-tab-dirty", "aria-label": "Unsaved changes" }, "●") : null]), ...(tab.closable ? [h("button", { type: "button", class: "affino-dock-tab-close", "data-dock-close": "", "aria-label": `Close ${tab.title}`, disabled: closeRequests.has(tab.panelId), onPointerdown: (event: PointerEvent) => event.stopPropagation(), onClick: (event: MouseEvent) => { event.stopPropagation(); tab.close() } }, "×")] : [])]))
        const active = group.active ?? group.panelIds[0] ?? ""
        const activeDefinition = props.engine.getPanelDefinition(active)
        const overflow = h("div", { class: "affino-dock-overflow" }, [h("label", { class: "affino-dock-overflow-label" }, [h("span", { class: "affino-dock-visually-hidden" }, `All tabs in ${group.id}`), h("select", { "aria-label": `All tabs in ${group.id}`, title: activeDefinition?.title ?? active, value: active, onChange: (event: Event) => { const id = (event.target as HTMLSelectElement).value; if (id) { props.engine.dispatch({ type: "activatePanel", panelId: id }); void nextTick(() => root.value?.querySelector<HTMLElement>(`[data-panel-id="${escapeId(id)}"][role="tab"]`)?.scrollIntoView?.({ block: "nearest", inline: "nearest" })) } } }, group.panelIds.map(id => h("option", { key: id, value: id, disabled: props.engine.getPanelDefinition(id)?.disabled }, props.engine.getPanelDefinition(id)?.title ?? id)))]), activeDefinition?.closable === false ? null : h("button", { type: "button", class: "affino-dock-overflow-close", "aria-label": `Close selected tab ${activeDefinition?.title ?? active}`, onClick: () => { void closeTab(active) } }, "×")])
        const tablistProps = Object.freeze({ role: "tablist" as const, "aria-orientation": "horizontal" as const, "aria-label": `Workspace group ${group.id}`, "data-dock-position": "center" as const, "data-dock-target": group.id })
        const headerProps: DockviewGroupHeaderProps = Object.freeze({ groupId: group.id, panelIds: group.panelIds, activePanelId: group.active, actions, tabs: Object.freeze(tabs), tablistProps })
        const showHeader = group.showHeader ?? props.showGroupHeaders
        const header = !showHeader ? null : h("div", { class: "affino-dock-tab-header", "data-group-header": group.id }, slots.groupHeader ? slots.groupHeader(headerProps) : [h("div", { class: "affino-dock-tabs", ...tablistProps }, defaultTabs), overflow, h("div", { class: "affino-dock-header-actions" }, slots.headerActions ? slots.headerActions(actions) : fallbackActions)])
        return h("section", { key: group.id, class: ["affino-dock-group", { "is-drop-target": drag.value?.targetGroupId === group.id, "is-collapsed": collapsed, "is-maximized": maximized }], "data-group-id": group.id, "data-visible": String(view?.visible !== false), "data-collapsed": String(collapsed), style: { "--affino-dock-header-height": showHeader ? "30px" : "0px" } }, [header, ...zones, dropIndicators])
      })
      const contents = groups.value.flatMap(group => group.panelIds.map(id => {
        const component = props.panels[id]
        const policy = props.renderPolicies[id] ?? "eager"
        const active = group.active === id
        const renderContent = !(policy === "active-only" && !active || policy === "lazy" && !mountedPanels.has(id) && !active)
        if (renderContent) mountedPanels.add(id)
        const resolved = resolvedById(group.id)
        const headerHeight = (group.showHeader ?? props.showGroupHeaders) ? 30 : 0
        return h("div", { key: id, id: `${props.workspaceId}-panel-${escapeId(id)}`, class: "affino-dock-panel-host", style: { left: `${resolved?.rect.x ?? 0}px`, top: `${(resolved?.rect.y ?? 0) + headerHeight}px`, width: `${resolved?.rect.width ?? 0}px`, height: `${Math.max(0, (resolved?.rect.height ?? 0) - headerHeight)}px`, display: active && resolved?.visible !== false && !resolved?.collapsed ? "block" : "none" }, "data-panel-active": String(active), "data-panel-id": id, "data-panel-group": group.id, "data-render-policy": policy, "data-rendered": String(renderContent) }, renderContent ? [component ? h(markRaw(toRaw(component))) : h("div", { role: "status" }, "Panel component is not registered")] : [])
      }))
      const splitters: VNode[] = []
      const visitSplitters = (node: typeof renderLayout.value.root, resolved: DockResolvedNode | null) => {
        if (!node || snapshot.value.maximizedGroupId || node.type !== "split" || resolved?.type !== "split" || resolved.visible === false || !resolved.children) return
        node.children.forEach((child, index) => {
          if (child.type === "split") visitSplitters(child, resolved.children?.[index] ?? null)
          if (index >= node.children.length - 1) return
          const before = resolved.children?.[index]
          if (!before) return
          const horizontal = node.axis === "x"
          const position = horizontal ? before.rect.x + before.rect.width : before.rect.y + before.rect.height
          const firstSpec = node.sizes[index]!, secondSpec = node.sizes[index + 1]!
          const minimum = Math.max(firstSpec.min ?? 0, before.constraints?.minimum ?? 0)
          const maximum = Math.min(firstSpec.max ?? Infinity, before.constraints?.maximum ?? Infinity)
          const disabled = firstSpec.resizable === false || secondSpec.resizable === false || !!before.collapsed || !!resolved.children[index + 1]?.collapsed
          const value = horizontal ? before.rect.width : before.rect.height
          splitters.push(h("div", { key: `${node.id}-splitter-${index}`, class: ["affino-dock-split-handle", horizontal ? "is-x" : "is-y", { "is-disabled": disabled, "is-active": resizeDrag.value?.split.id === node.id && resizeDrag.value.childIndex === index }], role: "separator", tabindex: disabled ? -1 : 0, "aria-orientation": horizontal ? "vertical" : "horizontal", "aria-disabled": String(disabled), "aria-valuenow": Math.round(value), "aria-valuemin": minimum, "aria-valuemax": Number.isFinite(maximum) ? maximum : undefined, "data-split-id": node.id, "data-splitter-index": index, style: { left: horizontal ? `${position}px` : `${resolved.rect.x}px`, top: horizontal ? `${resolved.rect.y}px` : `${position}px`, width: horizontal ? `${props.splitterSize}px` : `${resolved.rect.width}px`, height: horizontal ? `${resolved.rect.height}px` : `${props.splitterSize}px`, "--affino-splitter-hit-size": "16px" }, onPointerdown: (event: PointerEvent) => startSplitResize(node, index, event), onPointermove: moveSplitResize, onPointerup: endSplitResize, onPointercancel: (event: PointerEvent) => { if (resizeDrag.value?.pointerId === event.pointerId) finishResize(false) }, onKeydown: (event: KeyboardEvent) => keySplitResize(node, index, event) }))
        })
      }
      visitSplitters(renderLayout.value.root, rects.value[0] ?? null)
      const previewNode = drag.value?.position !== "center" && drag.value?.candidate?.result.status === "committed" && drag.value.candidate.panelGroupId ? resolvedById(drag.value.candidate.panelGroupId, drag.value.candidate.resolved) : null
      return h("div", { ref: root, class: ["affino-dockview", { "is-dragging": drag.value?.active }], "data-dockview-id": props.workspaceId, tabindex: -1, onVnodeUpdated: measure }, [
        ...groupNodes,
        ...contents,
        ...splitters,
        ...(drag.value?.active ? [h("div", { class: "affino-dock-drag-ghost", style: { left: `${drag.value.clientX - drag.value.rootX + 12}px`, top: `${drag.value.clientY - drag.value.rootY + 12}px` }, "aria-hidden": "true" }, props.engine.getPanelDefinition(drag.value.panelId)?.title ?? drag.value.panelId)] : []),
        ...(previewNode && drag.value?.candidate?.result.status === "committed" ? [h("div", { class: "affino-dock-preview", style: { left: `${previewNode.rect.x}px`, top: `${previewNode.rect.y}px`, width: `${previewNode.rect.width}px`, height: `${previewNode.rect.height}px` }, "data-preview-group": previewNode.id, "data-preview-target": drag.value.targetGroupId, "data-preview-position": drag.value.position, "data-preview-feasible": drag.value.candidate.diagnostics.every(item => item.feasible) ? "true" : "false", "aria-hidden": "true" })] : []),
        ...(drag.value?.active && drag.value.candidate?.result.status === "rejected" ? [h("div", { class: "affino-dock-invalid-feedback", role: "status" }, drag.value.candidate.result.reason ?? "Docking is not allowed")] : []),
      ])
    }
  },
})

function escapeId(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(value)
  return value.replace(/[^a-zA-Z0-9_-]/g, character => `\\${character}`)
}

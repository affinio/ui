import type { DockAxis, DockCandidate, DockCommand, DockCommandResult, DockLayout, DockLayoutNode, DockPanelDefinition, DockRect, DockResizeCandidate, DockResolvedNode, DockSizeSpec, DockSnapshot, DockSplitNode, DockTabGroupNode } from "./types.js"

export interface DockviewEngine {
  getState(): DockSnapshot
  getSnapshot(): DockSnapshot
  getResolvedLayout(size: DockRect, splitterSize?: number): readonly DockResolvedNode[]
  getResizeCandidate(splitId: string, childIndex: number, size: number, container: DockRect, splitterSize?: number, options?: { mode?: "adjacent" | "cascade" }): DockResizeCandidate
  commitResizeCandidate(candidate: DockResizeCandidate): DockCommandResult
  getDockCandidate(command: Extract<DockCommand, { type: "dockPanel" }>, container: DockRect, splitterSize?: number): DockCandidate
  commitDockCandidate(candidate: DockCandidate): DockCommandResult
  resizeAdjacent(splitId: string, childIndex: number, size: number, container: DockRect, splitterSize?: number, options?: { mode?: "adjacent" | "cascade" }): DockCommandResult
  dispatch(command: DockCommand): DockCommandResult
  dispatchBatch(commands: readonly DockCommand[]): DockCommandResult
  getPanelLocation(panelId: string): string | null
  getPanelDefinition(panelId: string): DockPanelDefinition | null
  getPanelDefinitions(): readonly DockPanelDefinition[]
  registerPanel(definition: DockPanelDefinition): DockCommandResult
  updatePanelMetadata(panelId: string, metadata: Partial<Omit<DockPanelDefinition, "id">>): DockCommandResult
  unregisterPanel(panelId: string): DockCommandResult
  serialize(): string
  restore(value: string | DockLayout | import("./types.js").DockSerializedState): DockCommandResult
  reset(): DockCommandResult
  subscribe(listener: (snapshot: DockSnapshot) => void): { unsubscribe(): void }
  dispose(): void
}

export function createDockviewEngine(options: { layout?: DockLayout; panels?: readonly DockPanelDefinition[] } = {}): DockviewEngine {
  const panels = options.panels ?? []
  const definitions = new Map<string, DockPanelDefinition>()
  for (const panel of panels) {
    if (!validPanelDefinition(panel) || definitions.has(panel.id)) throw new Error(`Invalid or duplicate Dockview panel definition: ${panel.id}`)
    definitions.set(panel.id, freezePanelDefinition(panel))
  }
  const initialLayout = options.layout ?? { version: 1, root: null }
  const initialError = validateLayout(initialLayout)
  if (initialError) throw new Error(`Invalid Dockview layout: ${initialError}`)
  const defaultLayout = freezeLayout(recoverMissing(initialLayout, definitions))
  let layout = defaultLayout
  let maximizedGroupId: string | null = null
  let collapsedRegions: readonly import("./types.js").DockCollapsedRegion[] = Object.freeze([])
  let disposed = false
  let revision = 0
  const listeners = new Set<(snapshot: DockSnapshot) => void>()
  const panelSnapshot = () => Object.freeze([...definitions.values()])
  const presentationSnapshot = (): import("./types.js").DockPresentationState => Object.freeze({ maximizedGroupId, collapsedRegions })
  let snapshot: DockSnapshot = Object.freeze({ layout, presentation: presentationSnapshot(), maximizedGroupId, collapsedRegions, panels: panelSnapshot() })

  const publish = (next: DockLayout): void => {
    layout = freezeLayout(normalize(next).layout)
    collapsedRegions = Object.freeze(collapsedRegions.filter(region => {
      const group = findNode(layout.root, region.nodeId)
      return group?.type === "tabs" && parentSplit(layout.root, group.id) !== null && group.panelIds.every(id => definitions.get(id)?.collapsible !== false)
    }))
    if (maximizedGroupId && findNode(layout.root, maximizedGroupId)?.type !== "tabs") maximizedGroupId = null
    revision++
    snapshot = Object.freeze({ layout, presentation: presentationSnapshot(), maximizedGroupId, collapsedRegions, panels: panelSnapshot() })
    for (const listener of [...listeners]) listener(snapshot)
  }
  const publishPresentation = (): void => {
    revision++
    snapshot = Object.freeze({ layout, presentation: presentationSnapshot(), maximizedGroupId, collapsedRegions, panels: panelSnapshot() })
    for (const listener of [...listeners]) listener(snapshot)
  }
  const applyPresentation = (command: Extract<DockCommand, { type: "collapseRegion" | "expandRegion" | "maximizeGroup" | "restorePresentation" }>): DockCommandResult => {
    if (command.type === "restorePresentation") {
      if (maximizedGroupId === null) return { status: "unchanged" }
      maximizedGroupId = null; publishPresentation(); return { status: "committed" }
    }
    if (command.type === "maximizeGroup") {
      const group = findNode(layout.root, command.groupId)
      if (!group || group.type !== "tabs") return { status: "rejected", reason: "invalid-target" }
      if (group.panelIds.some(id => definitions.get(id)?.maximizable === false)) return { status: "rejected", reason: "not-maximizable" }
      if (collapsedRegions.some(region => region.nodeId === group.id)) return { status: "rejected", reason: "target-collapsed" }
      if (maximizedGroupId === group.id) return { status: "unchanged" }
      maximizedGroupId = group.id; publishPresentation(); return { status: "committed" }
    }
    const group = findNode(layout.root, command.nodeId)
    if (!group || group.type !== "tabs" || !parentSplit(layout.root, group.id)) return { status: "rejected", reason: "invalid-target" }
    if (command.type === "expandRegion") {
      if (!collapsedRegions.some(region => region.nodeId === group.id)) return { status: "unchanged" }
      collapsedRegions = Object.freeze(collapsedRegions.filter(region => region.nodeId !== group.id)); publishPresentation(); return { status: "committed" }
    }
    if (group.panelIds.some(id => definitions.get(id)?.collapsible === false)) return { status: "rejected", reason: "not-collapsible" }
    const size = command.size ?? 0
    if (!Number.isFinite(size) || size < 0) return { status: "rejected", reason: "invalid-size" }
    if (collapsedRegions.some(region => region.nodeId === group.id)) return { status: "unchanged" }
    const otherVisible = groups(layout.root).filter(item => item.id !== group.id && !collapsedRegions.some(region => region.nodeId === item.id))
    if (otherVisible.length === 0) return { status: "rejected", reason: "last-visible-region" }
    collapsedRegions = Object.freeze([...collapsedRegions, Object.freeze({ nodeId: group.id, size })]); publishPresentation(); return { status: "committed" }
  }
  const resolvePresentationFor = (targetLayout: DockLayout, size: DockRect, splitterSize = 4): readonly DockResolvedNode[] => {
    if (!targetLayout.root) return Object.freeze([])
    const validCollapsed = collapsedRegions.filter(region => findNode(targetLayout.root, region.nodeId)?.type === "tabs")
    const collapsed = new Map(validCollapsed.map(region => [region.nodeId, region.size]))
    let resolved = resolve(targetLayout.root, safeRect(size), safeSplitter(splitterSize), definitions, collapsed)
    if (maximizedGroupId && findNode(targetLayout.root, maximizedGroupId)?.type === "tabs") resolved = applyMaximizedPresentation(resolved, maximizedGroupId, safeRect(size), targetLayout.root, safeSplitter(splitterSize), definitions, collapsed)
    return freezeResolved(resolved)
  }
  const resolvePresentation = (size: DockRect, splitterSize = 4): readonly DockResolvedNode[] => resolvePresentationFor(layout, size, splitterSize)
  const checkDockVisibility = (command: Extract<DockCommand, { type: "dockPanel" }>): DockCommandResult | null => {
    if (collapsedRegions.some(region => region.nodeId === command.targetGroupId)) return { status: "rejected", reason: "target-collapsed" }
    if (maximizedGroupId && (command.position !== "center" || command.targetGroupId !== maximizedGroupId)) return { status: "rejected", reason: "target-not-visible" }
    const source = findPanel(layout.root, command.panelId)
    if (source && collapsedRegions.some(region => region.nodeId === source.id)) return { status: "rejected", reason: "source-collapsed" }
    return null
  }
  const dispatch = (command: DockCommand): DockCommandResult => {
    if (disposed) return { status: "rejected", reason: "disposed" }
    if (command.type === "collapseRegion" || command.type === "expandRegion" || command.type === "maximizeGroup" || command.type === "restorePresentation") return applyPresentation(command)
    if (command.type === "dockPanel") { const allowed = checkDockVisibility(command); if (allowed) return allowed }
    const effective = command.type === "openPanel" && !command.groupId && maximizedGroupId ? { ...command, groupId: maximizedGroupId } : command
    const result = apply(layout, effective, definitions, defaultLayout)
    if (result.status === "committed" && result.layout) publish(result.layout)
    return { status: result.status, reason: result.reason }
  }
  let api: DockviewEngine
  api = {
    getState: () => snapshot,
    getSnapshot: () => snapshot,
    getResolvedLayout: (size, splitterSize = 4) => resolvePresentation(size, splitterSize),
    getResizeCandidate(splitId, childIndex, size, container, splitterSize = 4, options) {
      const currentResolved = layout.root ? resolvePresentation(container, splitterSize) : []
      const target = findResolved(currentResolved, splitId)
      if (maximizedGroupId) return Object.freeze({ revision, layout, resolved: freezeResolved(currentResolved), command: { status: "rejected", reason: "presentation-restricted" } satisfies DockCommandResult })
      if (!Number.isFinite(size) || size < 0 && options?.mode !== "cascade") return Object.freeze({ revision, layout, resolved: freezeResolved(currentResolved), command: { status: "rejected", reason: "invalid-size" } satisfies DockCommandResult })
      if (!target || target.type !== "split") return Object.freeze({ revision, layout, resolved: freezeResolved(currentResolved), command: { status: "rejected", reason: "invalid-resize-target" } satisfies DockCommandResult })
      if (target.visible === false || target.children?.some(child => child.collapsed)) return Object.freeze({ revision, layout, resolved: freezeResolved(currentResolved), command: { status: "rejected", reason: "presentation-restricted" } satisfies DockCommandResult })
      if (target.constraints?.feasible === false) return Object.freeze({ revision, layout, resolved: freezeResolved(currentResolved), command: { status: "rejected", reason: "infeasible-layout" } satisfies DockCommandResult })
      const current = findNode(layout.root, splitId)
      if (!current || current.type !== "split" || !Number.isInteger(childIndex) || childIndex < 0 || childIndex >= current.children.length - 1) return Object.freeze({ revision, layout, resolved: freezeResolved(currentResolved), command: { status: "rejected", reason: "invalid-resize-target" } satisfies DockCommandResult })
      const firstSpec = current.sizes[childIndex]!, secondSpec = current.sizes[childIndex + 1]!
      if (firstSpec.resizable === false || secondSpec.resizable === false) return Object.freeze({ revision, layout, resolved: freezeResolved(currentResolved), command: { status: "rejected", reason: "resize-disabled" } satisfies DockCommandResult })
      const resolvedChildren = target.children ?? []
      const currentFirst = current.axis === "x" ? resolvedChildren[childIndex]?.rect.width : resolvedChildren[childIndex]?.rect.height
      const currentSecond = current.axis === "x" ? resolvedChildren[childIndex + 1]?.rect.width : resolvedChildren[childIndex + 1]?.rect.height
      if (currentFirst === undefined || currentSecond === undefined) return Object.freeze({ revision, layout, resolved: freezeResolved(currentResolved), command: { status: "rejected", reason: "invalid-resize-target" } satisfies DockCommandResult })
      if (options?.mode === "cascade") {
        const axisSize = (index: number) => current.axis === "x" ? resolvedChildren[index]!.rect.width : resolvedChildren[index]!.rect.height
        const childSizes = current.children.map((_, index) => axisSize(index))
        const bounds = current.children.map((_, index) => childBounds(current, index, definitions, safeSplitter(splitterSize)))
        const delta = size - currentFirst
        const direction = Math.sign(delta)
        if (direction === 0) return Object.freeze({ revision, layout, resolved: freezeResolved(currentResolved), command: { status: "unchanged" } satisfies DockCommandResult })
        const capacity = (index: number, direction: number) => {
          if (current.sizes[index]!.resizable === false) return 0
          return Math.max(0, direction > 0 ? bounds[index]!.max - childSizes[index]! : childSizes[index]! - bounds[index]!.min)
        }
        let leftCapacity = 0
        for (let index = childIndex; index >= 0; index--) leftCapacity += capacity(index, direction)
        let rightCapacity = 0
        for (let index = childIndex + 1; index < childSizes.length; index++) rightCapacity += capacity(index, -direction)
        const amount = Math.min(Math.abs(delta), leftCapacity, rightCapacity)
        if (amount < 1e-7) return Object.freeze({ revision, layout, resolved: freezeResolved(currentResolved), command: { status: "unchanged" } satisfies DockCommandResult })
        const nextSizes = [...childSizes]
        let leftRemaining = amount
        for (let index = childIndex; index >= 0 && leftRemaining > 1e-7; index--) {
          const applied = Math.min(leftRemaining, capacity(index, direction))
          nextSizes[index] = nextSizes[index]! + direction * applied
          leftRemaining -= applied
        }
        let rightRemaining = amount
        for (let index = childIndex + 1; index < nextSizes.length && rightRemaining > 1e-7; index++) {
          const applied = Math.min(rightRemaining, capacity(index, -direction))
          nextSizes[index] = nextSizes[index]! - direction * applied
          rightRemaining -= applied
        }
        const flexTotal = current.sizes.reduce((total, spec, index) => total + (spec.mode === "flex" ? nextSizes[index]! : 0), 0)
        const sizes = current.sizes.map((spec, index) => spec.mode === "fixed"
          ? { ...spec, ...(Math.abs(nextSizes[index]! - childSizes[index]!) > 1e-7 ? { value: nextSizes[index]! } : {}) }
          : { ...spec, value: flexTotal > 1e-9 ? nextSizes[index]! / flexTotal : spec.value })
        const next = mapNode(layout.root, splitId, node => node.type === "split" ? ({ ...node, sizes }) : node)
        const candidate = freezeLayout(normalize({ version: 1, root: next }).layout)
        const resolved = candidate.root ? resolvePresentationFor(candidate, safeRect(container), splitterSize) : Object.freeze([])
        const candidateSplit = findResolved(resolved, splitId)
        const actualSizes = candidateSplit?.children?.map(child => current.axis === "x" ? child.rect.width : child.rect.height)
        const matches = actualSizes?.length === nextSizes.length && actualSizes.every((actual, index) => Math.abs(actual - nextSizes[index]!) < 1e-6)
        return Object.freeze({ revision, layout: matches ? candidate : layout, resolved: matches ? resolved : freezeResolved(currentResolved), command: matches ? { status: "committed" } satisfies DockCommandResult : { status: "rejected", reason: "invalid-resize-result" } satisfies DockCommandResult })
      }
      const pairTotal = currentFirst + currentSecond
      const firstBounds = childBounds(current, childIndex, definitions, safeSplitter(splitterSize))
      const secondBounds = childBounds(current, childIndex + 1, definitions, safeSplitter(splitterSize))
      const low = Math.max(firstBounds.min, pairTotal - secondBounds.max)
      const high = Math.min(firstBounds.max, pairTotal - secondBounds.min)
      if (low > high) return Object.freeze({ revision, layout, resolved: freezeResolved(currentResolved), command: { status: "rejected", reason: "constraint-conflict" } satisfies DockCommandResult })
      const firstSize = Math.max(low, Math.min(high, size)), secondSize = pairTotal - firstSize
      if (Math.abs(firstSize - currentFirst) < 1e-7) return Object.freeze({ revision, layout, resolved: freezeResolved(currentResolved), command: { status: "unchanged" } satisfies DockCommandResult })
      const sizes = [...current.sizes]
      sizes[childIndex] = { ...firstSpec, mode: "fixed", value: firstSize }
      if (secondSpec.mode === "fixed") sizes[childIndex + 1] = { ...secondSpec, value: secondSize }
      else {
        const total = current.axis === "x" ? target.rect.width : target.rect.height
        const available = Math.max(0, total - safeSplitter(splitterSize) * (current.children.length - 1))
        const fixedTotal = sizes.reduce((sum, spec, i) => i === childIndex + 1 || spec.mode === "flex" ? sum : sum + spec.value, 0)
        const flexSpace = Math.max(0, available - fixedTotal)
        const otherWeight = sizes.reduce((sum, spec, i) => i === childIndex + 1 || spec.mode !== "flex" ? sum : sum + spec.value, 0)
        const nextWeight = otherWeight > 0 ? (secondSize >= flexSpace ? Infinity : otherWeight * secondSize / Math.max(1e-9, flexSpace - secondSize)) : Math.max(secondSize, 1)
        if (!Number.isFinite(nextWeight)) return Object.freeze({ revision, layout, resolved: freezeResolved(currentResolved), command: { status: "rejected", reason: "constraint-conflict" } satisfies DockCommandResult })
        sizes[childIndex + 1] = { ...secondSpec, value: nextWeight }
      }
      const next = mapNode(layout.root, splitId, node => node.type === "split" ? ({ ...node, sizes }) : node)
      const resultLayout = normalize({ version: 1, root: next }).layout
      const candidate = freezeLayout(resultLayout)
      const resolved = candidate.root ? resolvePresentationFor(candidate, safeRect(container), splitterSize) : Object.freeze([])
      const candidateSplit = findResolved(resolved, splitId)
      const finalFirst = candidateSplit?.children?.[childIndex]
      const finalSecond = candidateSplit?.children?.[childIndex + 1]
      const actualFirst = finalFirst ? (current.axis === "x" ? finalFirst.rect.width : finalFirst.rect.height) : NaN
      const actualSecond = finalSecond ? (current.axis === "x" ? finalSecond.rect.width : finalSecond.rect.height) : NaN
      const status: DockCommandResult["status"] = !Number.isFinite(actualFirst) || !Number.isFinite(actualSecond) ? "rejected" : same(layout, candidate) ? "unchanged" : "committed"
      const reason = status === "rejected" ? "invalid-resize-result" : undefined
      return Object.freeze({ revision, layout: status === "rejected" ? layout : candidate, resolved: status === "rejected" ? freezeResolved(currentResolved) : resolved, command: { status, reason } satisfies DockCommandResult })
    },
    commitResizeCandidate(candidate) {
      if (disposed) return { status: "rejected", reason: "disposed" }
      if (candidate.revision !== revision) return { status: "rejected", reason: "stale-candidate" }
      if (candidate.command.status === "rejected") return candidate.command
      if (same(layout, candidate.layout)) return { status: "unchanged" }
      publish(candidate.layout)
      return { status: "committed" }
    },
    getDockCandidate(command, container, splitterSize = 4) {
      const visibilityResult = checkDockVisibility(command)
      const result: { status: DockCommandResult["status"]; reason?: string; layout?: DockLayout } = disposed ? { status: "rejected", reason: "disposed" } : visibilityResult ? { ...visibilityResult } : apply(layout, command, definitions, defaultLayout)
      const proposed = result.status === "committed" && result.layout ? freezeLayout(normalize(result.layout).layout) : layout
      const resolved = proposed.root ? resolvePresentationFor(proposed, safeRect(container), splitterSize) : Object.freeze([])
      const placement = result.status === "rejected" ? null : findPanel(proposed.root, command.panelId)?.id ?? null
      const diagnostics: DockResolvedNode[] = []
      const collect = (nodes: readonly DockResolvedNode[]) => nodes.forEach(node => { diagnostics.push(node); if (node.children) collect(node.children) })
      collect(resolved)
      return Object.freeze({ revision, command: Object.freeze({ ...command }), layout: proposed, resolved, result: { status: result.status, reason: result.reason }, targetGroupId: command.targetGroupId, panelGroupId: placement, diagnostics: Object.freeze(diagnostics.flatMap(node => [node.constraints, node.crossConstraints].filter((value): value is NonNullable<typeof value> => value !== undefined))) })
    },
    commitDockCandidate(candidate) {
      if (disposed) return { status: "rejected", reason: "disposed" }
      if (candidate.revision !== revision) return { status: "rejected", reason: "stale-candidate" }
      if (candidate.result.status === "rejected") return candidate.result
      const visibilityResult = checkDockVisibility(candidate.command)
      if (visibilityResult) return visibilityResult
      const result = apply(layout, candidate.command, definitions, defaultLayout)
      if (result.status === "rejected") return { status: "rejected", reason: result.reason }
      if (result.status === "unchanged" || !result.layout || same(layout, result.layout)) return { status: "unchanged" }
      if (!same(normalize(result.layout).layout, candidate.layout)) return { status: "rejected", reason: "candidate-mismatch" }
      publish(result.layout)
      return { status: "committed" }
    },
    resizeAdjacent(splitId, childIndex, size, container, splitterSize, options) {
      const candidate = api.getResizeCandidate(splitId, childIndex, size, container, splitterSize, options)
      return api.commitResizeCandidate(candidate)
    },
    dispatch,
    dispatchBatch(commands) {
      if (disposed) return { status: "rejected", reason: "disposed" }
      let candidate = layout
      for (const command of commands) {
        if (command.type === "collapseRegion" || command.type === "expandRegion" || command.type === "maximizeGroup" || command.type === "restorePresentation") return { status: "rejected", reason: "presentation-command-not-supported-in-batch" }
        if (command.type === "dockPanel") { const restricted = checkDockVisibility(command); if (restricted) return restricted }
        const result = apply(candidate, command, definitions, defaultLayout)
        if (result.status === "rejected") return { status: "rejected", reason: result.reason }
        if (result.layout) candidate = result.layout
      }
      if (same(layout, candidate)) return { status: "unchanged" }
      publish(candidate)
      return { status: "committed" }
    },
    getPanelLocation(panelId) { return findPanel(layout.root, panelId)?.id ?? null },
    getPanelDefinition(panelId) { return definitions.get(panelId) ?? null },
    getPanelDefinitions() { return snapshot.panels },
    registerPanel(definition) {
      if (disposed) return { status: "rejected", reason: "disposed" }
      if (!validPanelDefinition(definition)) return { status: "rejected", reason: "invalid-panel-definition" }
      if (definitions.has(definition.id)) return { status: "rejected", reason: "duplicate-panel-id" }
      definitions.set(definition.id, freezePanelDefinition(definition)); revision++
      snapshot = Object.freeze({ layout, presentation: presentationSnapshot(), maximizedGroupId, collapsedRegions, panels: panelSnapshot() })
      for (const listener of [...listeners]) listener(snapshot)
      return { status: "committed" }
    },
    updatePanelMetadata(panelId, metadata) {
      if (disposed) return { status: "rejected", reason: "disposed" }
      const previous = definitions.get(panelId)
      if (!previous) return { status: "rejected", reason: "panel-not-registered" }
      if ("id" in metadata || !validPanelDefinition({ ...previous, ...metadata, id: panelId })) return { status: "rejected", reason: "invalid-panel-definition" }
      const next = freezePanelDefinition({ ...previous, ...metadata, id: panelId })
      if (same(previous, next)) return { status: "unchanged" }
      definitions.set(panelId, next); revision++
      snapshot = Object.freeze({ layout, presentation: presentationSnapshot(), maximizedGroupId, collapsedRegions, panels: panelSnapshot() })
      for (const listener of [...listeners]) listener(snapshot)
      return { status: "committed" }
    },
    unregisterPanel(panelId) {
      if (disposed) return { status: "rejected", reason: "disposed" }
      if (!definitions.has(panelId)) return { status: "unchanged" }
      if (findPanel(layout.root, panelId)) return { status: "rejected", reason: "panel-open" }
      definitions.delete(panelId); revision++
      snapshot = Object.freeze({ layout, presentation: presentationSnapshot(), maximizedGroupId, collapsedRegions, panels: panelSnapshot() })
      for (const listener of [...listeners]) listener(snapshot)
      return { status: "committed" }
    },
    serialize() { return JSON.stringify({ version: 2, layout, collapsedRegions } satisfies import("./types.js").DockSerializedState) },
    restore(value) {
      let parsed: unknown
      try { parsed = typeof value === "string" ? JSON.parse(value) : value } catch { return { status: "rejected", reason: "invalid-json" } }
      const wrapped = isSerializedState(parsed)
      const restoredLayout = wrapped ? (parsed as import("./types.js").DockSerializedState).layout : parsed
      if (!isLayout(restoredLayout)) return { status: "rejected", reason: "invalid-layout" }
      const validation = validateLayout(restoredLayout)
      if (validation) return { status: "rejected", reason: validation }
      const recovered = recoverMissing(restoredLayout, definitions)
      const recoveredCollapsed = wrapped ? normalizeCollapsed((parsed as import("./types.js").DockSerializedState).collapsedRegions, recovered) : Object.freeze([])
      const changed = !same(layout, recovered) || !same(collapsedRegions, recoveredCollapsed) || maximizedGroupId !== null
      if (!changed) return { status: "unchanged" }
      collapsedRegions = recoveredCollapsed; maximizedGroupId = null; publish(recovered)
      return { status: "committed" }
    },
    reset() { if (same(layout, defaultLayout) && collapsedRegions.length === 0 && maximizedGroupId === null) return { status: "unchanged" }; collapsedRegions = Object.freeze([]); maximizedGroupId = null; publish(defaultLayout); return { status: "committed" } },
    subscribe(listener) { if (disposed) return { unsubscribe() {} }; listeners.add(listener); listener(snapshot); return { unsubscribe: () => listeners.delete(listener) } },
    dispose() { if (disposed) return; disposed = true; listeners.clear() },
  }
  return api
}

export function validateLayout(layout: DockLayout): string | null {
  if (layout.version !== 1) return "unsupported-version"
  const nodes = new Set<string>(), panels = new Set<string>()
  const visit = (node: DockLayoutNode): string | null => {
    if (!node || typeof node !== "object") return "invalid-node"
    if (!node || typeof node.id !== "string" || !node.id || nodes.has(node.id)) return "duplicate-or-invalid-node-id"
    nodes.add(node.id)
    if (node.type === "tabs") {
      if (!Array.isArray(node.panelIds) || node.panelIds.length === 0) return "empty-tab-group"
      if (node.acceptsPanels !== undefined && typeof node.acceptsPanels !== "boolean") return "invalid-group-policy"
      if (node.allowedDockPositions !== undefined && (!Array.isArray(node.allowedDockPositions) || node.allowedDockPositions.some(position => !validDockPosition(position)))) return "invalid-group-policy"
      if (node.showHeader !== undefined && typeof node.showHeader !== "boolean") return "invalid-group-header"
      for (const id of node.panelIds) { if (typeof id !== "string" || !id || panels.has(id)) return "duplicate-or-invalid-panel-id"; panels.add(id) }
      if (node.activePanelId !== null && typeof node.activePanelId !== "string") return "invalid-active-panel"
      if (node.activePanelId !== null && !node.panelIds.includes(node.activePanelId)) return "invalid-active-panel"
      return null
    }
    if (node.type !== "split" || (node.axis !== "x" && node.axis !== "y") || !Array.isArray(node.children) || !Array.isArray(node.sizes) || node.children.length < 2 || node.children.length !== node.sizes.length) return "invalid-split"
    for (const spec of node.sizes) if (!validSize(spec)) return "invalid-size"
    for (const child of node.children) { const error = visit(child); if (error) return error }
    return null
  }
  return layout.root === null ? null : visit(layout.root)
}

export function resolveDockLayout(root: DockLayoutNode, rect: DockRect, splitterSize = 4, panels: readonly DockPanelDefinition[] = []): readonly DockResolvedNode[] {
  const definitions = new Map(panels.map(panel => [panel.id, panel]))
  return freezeResolved(resolve(root, safeRect(rect), safeSplitter(splitterSize), definitions))
}

function apply(layout: DockLayout, command: DockCommand, definitions: Map<string, DockPanelDefinition>, defaultLayout: DockLayout): { status: DockCommandResult["status"]; reason?: string; layout?: DockLayout } {
  let root = layout.root
  if (command.type === "replaceLayout") {
    const error = validateLayout(command.layout)
    return error ? { status: "rejected", reason: error } : same(layout, command.layout) ? { status: "unchanged" } : { status: "committed", layout: command.layout }
  }
  if (command.type === "openPanel") {
    if (!definitions.has(command.panelId)) return { status: "rejected", reason: "panel-not-registered" }
    if (definitions.get(command.panelId)?.disabled) return { status: "rejected", reason: "panel-disabled" }
    if (findPanel(root, command.panelId)) return { status: "unchanged" }
    const target = command.groupId ? findNode(root, command.groupId) : firstTabs(root)
    if (command.groupId && (!target || target.type !== "tabs")) return { status: "rejected", reason: "invalid-target" }
    if (target?.type === "tabs") root = mapNode(root, target.id, node => node.type === "tabs" ? ({ ...node, panelIds: [...node.panelIds, command.panelId], activePanelId: command.panelId }) : node)
    else root = { id: "group-1", type: "tabs", panelIds: [command.panelId], activePanelId: command.panelId }
  } else if (command.type === "closePanel") {
    const definition = definitions.get(command.panelId), group = findPanel(root, command.panelId)
    if (definition?.closable === false) return { status: "rejected", reason: "panel-not-closable" }
    if (!group) return { status: "unchanged" }
    const ids = group.panelIds.filter(id => id !== command.panelId)
    const replacement: DockLayoutNode | null = ids.length ? { ...group, panelIds: ids, activePanelId: group.activePanelId === command.panelId ? ids[Math.min(group.panelIds.indexOf(command.panelId), ids.length - 1)]! : group.activePanelId } : null
    root = replaceNode(root, group.id, replacement)
  } else if (command.type === "activatePanel") {
    const group = findPanel(root, command.panelId)
    if (!group) return { status: "rejected", reason: "panel-not-open" }
    if (definitions.get(command.panelId)?.disabled) return { status: "rejected", reason: "panel-disabled" }
    if (group.activePanelId === command.panelId) return { status: "unchanged" }
    root = mapNode(root, group.id, node => node.type === "tabs" ? ({ ...node, activePanelId: command.panelId }) : node)
  } else if (command.type === "reorderPanel") {
    const group = findPanel(root, command.panelId)
    if (!group) return { status: "rejected", reason: "panel-not-open" }
    if (definitions.get(command.panelId)?.disabled) return { status: "rejected", reason: "panel-disabled" }
    const ids = [...group.panelIds], old = ids.indexOf(command.panelId), index = Math.max(0, Math.min(ids.length - 1, Math.trunc(command.index)))
    if (old === index) return { status: "unchanged" }
    ids.splice(old, 1); ids.splice(index, 0, command.panelId)
    root = mapNode(root, group.id, node => node.type === "tabs" ? ({ ...node, panelIds: ids }) : node)
  } else if (command.type === "dockPanel") {
    const panel = definitions.get(command.panelId)
    const source = findPanel(root, command.panelId), target = findNode(root, command.targetGroupId)
    if (!panel) return { status: "rejected", reason: "panel-not-registered" }
    if (!target || target.type !== "tabs") return { status: "rejected", reason: "invalid-target" }
    const sameGroup = source?.id === target.id
    if (panel.disabled) return { status: "rejected", reason: "panel-disabled" }
    if (sameGroup && command.position === "center" && command.insertionIndex === undefined) return { status: "unchanged" }
    if (sameGroup && command.position !== "center" && source.panelIds.length === 1) return { status: "unchanged" }
    if (command.insertionIndex !== undefined && (!Number.isInteger(command.insertionIndex) || command.insertionIndex < 0)) return { status: "rejected", reason: "invalid-insertion-index" }
    if (command.position === "center" && command.insertionIndex !== undefined) {
      const maximum = sameGroup ? target.panelIds.length - 1 : target.panelIds.length
      if (command.insertionIndex > maximum) return { status: "rejected", reason: "invalid-insertion-index" }
      if (sameGroup && target.panelIds.length === 1) return { status: "unchanged" }
    }
    if (sameGroup && command.position === "center") {
      const panelIds = [...target.panelIds], oldIndex = panelIds.indexOf(command.panelId)
      const insertionIndex = command.insertionIndex ?? oldIndex
      if (insertionIndex < 0 || oldIndex < 0) return { status: "rejected", reason: "source-panel-missing" }
      panelIds.splice(oldIndex, 1)
      panelIds.splice(insertionIndex, 0, command.panelId)
      if (panelIds.every((id, index) => id === target.panelIds[index])) return { status: "unchanged" }
      if (panel.movable === false) return { status: "rejected", reason: "panel-not-movable" }
      if (panel.allowedDockPositions && !panel.allowedDockPositions.includes("center")) return { status: "rejected", reason: "position-not-allowed" }
      root = mapNode(root, target.id, node => node.type === "tabs" ? { ...node, panelIds } : node)
      const reordered = normalize({ version: 1, root }).layout
      return { status: "committed", layout: reordered }
    }
    if (!sameGroup && target.acceptsPanels === false) return { status: "rejected", reason: "target-rejects-panels" }
    if (!sameGroup && panel.allowedTargetGroupIds && !panel.allowedTargetGroupIds.includes(target.id)) return { status: "rejected", reason: "target-not-allowed" }
    if (panel.allowedDockPositions && !panel.allowedDockPositions.includes(command.position) || target.allowedDockPositions && !target.allowedDockPositions.includes(command.position)) return { status: "rejected", reason: "position-not-allowed" }
    if (source && panel.movable === false) return { status: "rejected", reason: "panel-not-movable" }
    let without = root
    if (source) {
      const ids = source.panelIds.filter(id => id !== command.panelId)
      const activePanelId = source.activePanelId === command.panelId ? ids[Math.min(source.panelIds.indexOf(command.panelId), ids.length - 1)] ?? null : source.activePanelId
      without = replaceNode(root, source.id, ids.length ? { ...source, panelIds: ids, activePanelId } : null)
      without = normalize({ version: 1, root: without }).layout.root
    }
    const currentTarget = findNode(without, target.id)
    if (!currentTarget || currentTarget.type !== "tabs") return { status: "rejected", reason: "target-removed" }
    if (command.position === "center") {
      const maxIndex = currentTarget.panelIds.length
      const insertionIndex = command.insertionIndex ?? currentTarget.panelIds.length
      if (insertionIndex > maxIndex) return { status: "rejected", reason: "invalid-insertion-index" }
      const panelIds = [...currentTarget.panelIds]
      panelIds.splice(insertionIndex, 0, command.panelId)
      root = mapNode(without, currentTarget.id, node => node.type === "tabs" ? { ...node, panelIds, activePanelId: command.panelId } : node)
    } else {
      const axis: DockAxis = command.position === "left" || command.position === "right" ? "x" : "y"
      const before = command.position === "left" || command.position === "top"
      const newGroupId = uniqueId(without, `${command.panelId}-group`)
      const newGroup: DockTabGroupNode = { id: newGroupId, type: "tabs", panelIds: [command.panelId], activePanelId: command.panelId }
      const parent = findParent(without, currentTarget.id)
      if (parent?.axis === axis) {
        const index = parent.children.findIndex(child => child.id === currentTarget.id) + (before ? 0 : 1)
        const children = [...parent.children], sizes = [...parent.sizes]
        children.splice(index, 0, newGroup)
        sizes.splice(index, 0, { mode: "flex", value: 1 })
        root = mapNode(without, parent.id, node => node.type === "split" ? { ...node, children, sizes } : node)
      } else {
        const split: DockSplitNode = { id: uniqueId(without, `${currentTarget.id}-split`), type: "split", axis, children: before ? [newGroup, currentTarget] : [currentTarget, newGroup], sizes: [{ mode: "flex", value: 1 }, { mode: "flex", value: 1 }] }
        root = replaceNode(without, currentTarget.id, split)
      }
    }
    const validation = validateLayout({ version: 1, root })
    if (validation) return { status: "rejected", reason: validation }
  } else if (command.type === "resizeSplit") {
    const split = findNode(root, command.splitId)
    if (!split || split.type !== "split" || command.sizes.length !== split.children.length || command.sizes.some(size => !Number.isFinite(size) || size < 0)) return { status: "rejected", reason: "invalid-sizes" }
    const total = command.sizes.reduce((a, b) => a + b, 0)
    if (total <= 0) return { status: "rejected", reason: "invalid-sizes" }
    const sizes = command.sizes.map(value => ({ mode: "flex" as const, value: value / total }))
    if (same(split.sizes, sizes)) return { status: "unchanged" }
    root = mapNode(root, split.id, node => ({ ...node, sizes }))
  } else if (command.type === "setPreferredSize") {
    const split = findNode(root, command.splitId)
    if (!split || split.type !== "split" || !Number.isInteger(command.childIndex) || command.childIndex < 0 || command.childIndex >= split.children.length) return { status: "rejected", reason: "invalid-resize-target" }
    if (!validSize(command.size)) return { status: "rejected", reason: "invalid-size" }
    if (same(split.sizes[command.childIndex], command.size)) return { status: "unchanged" }
    root = mapNode(root, split.id, node => { if (node.type !== "split") return node; const sizes = [...node.sizes]; sizes[command.childIndex] = { ...command.size }; return { ...node, sizes } })
  } else if (command.type === "resizeChild") {
    const split = findNode(root, command.splitId)
    if (!Number.isInteger(command.childIndex) || !split || split.type !== "split" || command.childIndex < 0 || command.childIndex >= split.children.length) return { status: "rejected", reason: "invalid-resize-target" }
    if (!Number.isFinite(command.size) || command.size < 0) return { status: "rejected", reason: "invalid-size" }
    const current = split.sizes[command.childIndex]!
    const bounds = measureConstraint(split.children[command.childIndex]!, split.axis, definitions, 4)
    if (current.resizable === false) return { status: "rejected", reason: "resize-disabled" }
    if (command.size < Math.max(current.min ?? 0, bounds.min) || command.size > Math.min(current.max ?? Infinity, bounds.max)) return { status: "rejected", reason: "constraint-violation" }
    if (current.mode === "fixed" && current.value === command.size) return { status: "unchanged" }
    const next: DockSizeSpec = { ...current, mode: "fixed", value: command.size }
    root = mapNode(root, split.id, node => { if (node.type !== "split") return node; const sizes = [...node.sizes]; sizes[command.childIndex] = next; return { ...node, sizes } })
  } else if (command.type === "equalizeSplit") {
    const split = findNode(root, command.splitId)
    if (!split || split.type !== "split") return { status: "rejected", reason: "invalid-resize-target" }
    const sizes = split.sizes.map(spec => ({ mode: "flex" as const, value: 1, ...(spec.min === undefined ? {} : { min: spec.min }), ...(spec.max === undefined ? {} : { max: spec.max }) }))
    if (same(split.sizes, sizes)) return { status: "unchanged" }
    root = mapNode(root, split.id, node => node.type === "split" ? ({ ...node, sizes }) : node)
  } else if (command.type === "resetSplit") {
    const split = findNode(root, command.splitId), defaults = findNode(defaultLayout.root, command.splitId)
    if (!split || split.type !== "split" || !defaults || defaults.type !== "split") return { status: "rejected", reason: "invalid-resize-target" }
    if (same(split.sizes, defaults.sizes)) return { status: "unchanged" }
    root = mapNode(root, split.id, node => node.type === "split" ? ({ ...node, sizes: defaults.sizes }) : node)
  }
  const next = normalize({ version: 1, root }).layout
  const error = validateLayout(next)
  return error ? { status: "rejected", reason: error } : same(layout, next) ? { status: "unchanged" } : { status: "committed", layout: next }
}

function resolve(node: DockLayoutNode, rect: DockRect, splitter: number, definitions: Map<string, DockPanelDefinition>, collapsed = new Map<string, number>()): DockResolvedNode[] {
  const status = (available: number, min: number, max: number, unused = 0, compressed = 0): NonNullable<DockResolvedNode["constraints"]> => Object.freeze({ feasible: min <= available && max >= min, conflict: max < min, available, minimum: min, maximum: Number.isFinite(max) ? max : null, unused, compressed: Math.max(compressed, min - available, min - max, 0) })
  if (node.type === "tabs") {
    const x = measureConstraint(node, "x", definitions, splitter, collapsed), y = measureConstraint(node, "y", definitions, splitter, collapsed)
    const isCollapsed = collapsed.has(node.id)
    return [{ id: node.id, type: "tabs", rect, visible: true, collapsed: isCollapsed, maximized: false, constraints: status(rect.width, isCollapsed ? 0 : x.min, x.max, Math.max(0, rect.width - x.max), isCollapsed ? 0 : Math.max(0, x.min - rect.width)), crossConstraints: status(rect.height, y.min, y.max, Math.max(0, rect.height - y.max), Math.max(0, y.min - rect.height)) }]
  }
  const total = node.axis === "x" ? rect.width : rect.height
  const gap = Math.min(splitter, node.children.length > 1 ? total / (node.children.length - 1) : 0)
  const content = Math.max(0, total - gap * (node.children.length - 1))
  const bounds = node.children.map((child, i) => {
    const measured = measureConstraint(child, node.axis, definitions, splitter, collapsed)
    const spec = node.sizes[i]!
    const collapsedSize = collapsed.get(child.id)
    return collapsedSize === undefined ? { min: Math.max(spec.min ?? 0, measured.min), max: Math.min(spec.max ?? Infinity, measured.max) } : { min: collapsedSize, max: collapsedSize }
  })
  const fixedTotal = node.sizes.reduce((sum, spec, i) => sum + (collapsed.has(node.children[i]!.id) ? collapsed.get(node.children[i]!.id)! : spec.mode === "fixed" ? spec.value : 0), 0)
  const flexTotal = node.sizes.reduce((sum, spec, i) => sum + (!collapsed.has(node.children[i]!.id) && spec.mode === "flex" ? spec.value : 0), 0)
  const flexSpace = Math.max(0, content - fixedTotal)
  const base = node.sizes.map((spec, i) => collapsed.has(node.children[i]!.id) ? collapsed.get(node.children[i]!.id)! : spec.mode === "fixed" ? spec.value : flexTotal > 0 ? flexSpace * spec.value / flexTotal : 0)
  const minimumTotal = bounds.reduce((sum, item) => sum + item.min, 0)
  const allocation = allocateSizes(base, bounds.map(b => b.min), bounds.map(b => b.max), node.sizes.map(s => s.mode === "flex" ? s.value : 0), content)
  let offset = 0
  const children = node.children.map((child, i) => {
    const childSize = allocation.sizes[i]!
    const childRect = node.axis === "x" ? { x: rect.x + offset, y: rect.y, width: childSize, height: rect.height } : { x: rect.x, y: rect.y + offset, width: rect.width, height: childSize }
    offset += childSize + gap
    return resolve(child, childRect, splitter, definitions, collapsed)[0]!
  })
  const available = content
  const ownBounds = measureConstraint(node, node.axis, definitions, splitter, collapsed)
  const crossAxis: DockAxis = node.axis === "x" ? "y" : "x"
  const crossBounds = measureConstraint(node, crossAxis, definitions, splitter, collapsed)
  const crossAvailable = crossAxis === "x" ? rect.width : rect.height
  return [{ id: node.id, type: "split", rect, children: Object.freeze(children), constraints: status(total, ownBounds.min, ownBounds.max, allocation.unused, allocation.compressed), crossConstraints: status(crossAvailable, crossBounds.min, crossBounds.max, Math.max(0, crossAvailable - crossBounds.max), Math.max(0, crossBounds.min - crossAvailable)) }]
}

function measureConstraint(node: DockLayoutNode, axis: DockAxis, definitions: Map<string, DockPanelDefinition>, splitter: number, collapsed = new Map<string, number>()): { min: number; max: number } {
  if (node.type === "tabs") {
    const panels = node.panelIds.map(id => definitions.get(id)).filter((panel): panel is DockPanelDefinition => panel !== undefined)
    if (!panels.length || collapsed.has(node.id)) return { min: 0, max: Infinity }
    const minima = panels.map(panel => axis === "x" ? panel.minWidth ?? 0 : panel.minHeight ?? 0)
    const maxima = panels.map(panel => axis === "x" ? panel.maxWidth ?? Infinity : panel.maxHeight ?? Infinity)
    return { min: Math.max(...minima), max: Math.min(...maxima) }
  }
  const children = node.children.map((child, i) => {
    const measured = measureConstraint(child, axis, definitions, splitter, collapsed)
    if (axis !== node.axis) return measured
    const spec = node.sizes[i]!
    if (collapsed.has(child.id)) { const size = collapsed.get(child.id)!; return { min: size, max: size } }
    return { min: Math.max(spec.min ?? 0, measured.min), max: Math.min(spec.max ?? Infinity, measured.max) }
  })
  if (axis === node.axis) return { min: children.reduce((sum, child) => sum + child.min, 0) + splitter * (children.length - 1), max: children.reduce((sum, child) => sum + child.max, 0) + splitter * (children.length - 1) }
  return { min: Math.max(...children.map(child => child.min)), max: Math.min(...children.map(child => child.max)) }
}

function childBounds(split: DockSplitNode, index: number, definitions: Map<string, DockPanelDefinition>, splitter: number): { min: number; max: number } {
  const spec = split.sizes[index]!
  const subtree = measureConstraint(split.children[index]!, split.axis, definitions, splitter)
  return { min: Math.max(spec.min ?? 0, subtree.min), max: Math.min(spec.max ?? Infinity, subtree.max) }
}

function allocateSizes(base: number[], mins: number[], maxs: number[], weights: number[], available: number): { sizes: number[]; unused: number; compressed: number } {
  const sizes = base.map((value, i) => Math.max(0, Math.min(maxs[i]!, Math.max(mins[i]!, value))))
  const minimumTotal = mins.reduce((sum, value) => sum + value, 0)
  if (minimumTotal > available) {
    const sum = sizes.reduce((a, b) => a + b, 0)
    const compressedSizes = sum > 0 ? sizes.map(size => size * available / sum) : sizes.map(() => available / Math.max(1, sizes.length))
    return { sizes: compressedSizes, unused: 0, compressed: minimumTotal - available }
  }
  let delta = available - sizes.reduce((a, b) => a + b, 0)
  if (delta > 1e-7) {
    let eligible = sizes.map((_, i) => i).filter(i => weights[i]! > 0 && sizes[i]! < maxs[i]! - 1e-7)
    for (let pass = 0; pass <= sizes.length && delta > 1e-7 && eligible.length; pass++) {
      const weightTotal = eligible.reduce((sum, i) => sum + weights[i]!, 0)
      if (weightTotal <= 0) break
      let used = 0
      for (const i of eligible) {
        const add = Math.min(maxs[i]! - sizes[i]!, delta * weights[i]! / weightTotal)
        sizes[i] = sizes[i]! + add; used += add
      }
      if (used < 1e-7) break
      delta -= used
      eligible = eligible.filter(i => sizes[i]! < maxs[i]! - 1e-7)
    }
  } else if (delta < -1e-7) {
    let remove = -delta
    let eligible = sizes.map((_, i) => i).filter(i => sizes[i]! > mins[i]! + 1e-7)
    for (let pass = 0; pass <= sizes.length && remove > 1e-7 && eligible.length; pass++) {
      const excess = eligible.reduce((sum, i) => sum + sizes[i]! - mins[i]!, 0)
      if (excess <= 0) break
      let used = 0
      for (const i of eligible) {
        const take = Math.min(sizes[i]! - mins[i]!, remove * (sizes[i]! - mins[i]!) / excess)
        sizes[i] = sizes[i]! - take; used += take
      }
      if (used < 1e-7) break
      remove -= used
      eligible = eligible.filter(i => sizes[i]! > mins[i]! + 1e-7)
    }
  }
  const unused = Math.max(0, available - sizes.reduce((a, b) => a + b, 0))
  return { sizes, unused, compressed: 0 }
}

function applyMaximizedPresentation(nodes: DockResolvedNode[], groupId: string, rect: DockRect, root: DockLayoutNode, splitter: number, definitions: Map<string, DockPanelDefinition>, collapsed: Map<string, number>): DockResolvedNode[] {
  const target = findNode(root, groupId)
  if (!target || target.type !== "tabs" || !nodes[0]) return nodes
  const maximized = resolve(target, rect, splitter, definitions, collapsed)[0]!
  const hide = (node: DockLayoutNode, resolved: DockResolvedNode): DockResolvedNode => {
    if (node.id === groupId) return { ...maximized, maximized: true, visible: true }
    if (node.type !== "split" || !resolved.children) return hideResolved(resolved, rect)
    const index = node.children.findIndex(child => contains(child, groupId))
    if (index < 0) return hideResolved(resolved, rect)
    return { ...resolved, rect, visible: true, children: resolved.children.map((child, i) => i === index ? hide(node.children[i]!, child) : hideResolved(child, rect)) }
  }
  return [hide(root, nodes[0])]
}

function hideResolved(node: DockResolvedNode, rect: DockRect): DockResolvedNode {
  return { ...node, visible: false, rect: { x: rect.x, y: rect.y, width: 0, height: 0 }, ...(node.children ? { children: node.children.map(child => hideResolved(child, rect)) } : {}) }
}

function contains(node: DockLayoutNode, id: string): boolean { return node.id === id || node.type === "split" && node.children.some(child => contains(child, id)) }

function parentSplit(root: DockLayoutNode | null, id: string): DockSplitNode | null {
  if (!root || root.type === "tabs") return null
  if (root.children.some(child => child.id === id)) return root
  for (const child of root.children) { const parent = parentSplit(child, id); if (parent) return parent }
  return null
}

function groups(root: DockLayoutNode | null): DockTabGroupNode[] {
  if (!root) return []
  return root.type === "tabs" ? [root] : root.children.flatMap(groups)
}

function isSerializedState(value: unknown): value is import("./types.js").DockSerializedState {
  if (!value || typeof value !== "object") return false
  const candidate = value as { version?: unknown; layout?: unknown; collapsedRegions?: unknown }
  return candidate.version === 2 && isLayout(candidate.layout) && Array.isArray(candidate.collapsedRegions)
}

function normalizeCollapsed(value: readonly import("./types.js").DockCollapsedRegion[], layout: DockLayout): readonly import("./types.js").DockCollapsedRegion[] {
  const seen = new Set<string>(), allGroups = groups(layout.root).filter(group => parentSplit(layout.root, group.id))
  const result = value.filter(item => {
    if (!item || typeof item.nodeId !== "string" || !Number.isFinite(item.size) || item.size < 0 || seen.has(item.nodeId) || !allGroups.some(group => group.id === item.nodeId)) return false
    seen.add(item.nodeId); return true
  })
  if (allGroups.length > 0 && result.length >= allGroups.length) result.pop()
  return Object.freeze(result.map(item => Object.freeze({ nodeId: item.nodeId, size: item.size })))
}
function normalize(layout: DockLayout): { layout: DockLayout } {
  const clean = (node: DockLayoutNode | null): DockLayoutNode | null => {
    if (!node) return null
    if (node.type === "tabs") return node.panelIds.length ? { ...node, activePanelId: node.activePanelId && node.panelIds.includes(node.activePanelId) ? node.activePanelId : node.panelIds[0]! } : null
    const pairs = node.children.map((child, i) => ({ child: clean(child), size: node.sizes[i] })).filter((pair): pair is { child: DockLayoutNode; size: DockSizeSpec } => pair.child !== null)
    if (pairs.length === 0) return null
    if (pairs.length === 1) return pairs[0]!.child
    return { ...node, children: pairs.map(p => p.child), sizes: pairs.map(p => p.size) }
  }
  return { layout: { version: 1, root: clean(layout.root) } }
}
function recoverMissing(layout: DockLayout, defs: Map<string, DockPanelDefinition>): DockLayout {
  const prune = (node: DockLayoutNode | null): DockLayoutNode | null => {
    if (!node) return null
    if (node.type === "tabs") {
      const panelIds = node.panelIds.filter(id => defs.has(id))
      if (!panelIds.length) return null
      return { ...node, panelIds, activePanelId: node.activePanelId && panelIds.includes(node.activePanelId) ? node.activePanelId : panelIds[0]! }
    }
    const pairs = node.children.map((child, index) => ({ child: prune(child), size: node.sizes[index] })).filter((pair): pair is { child: DockLayoutNode; size: DockSizeSpec } => pair.child !== null)
    return pairs.length ? { ...node, children: pairs.map(pair => pair.child), sizes: pairs.map(pair => pair.size) } : null
  }
  return normalize({ version: 1, root: prune(layout.root) }).layout
}
function validSize(size: DockSizeSpec): boolean { return (size.mode === "fixed" || size.mode === "flex") && Number.isFinite(size.value) && size.value >= 0 && (size.min === undefined || Number.isFinite(size.min) && size.min >= 0) && (size.max === undefined || Number.isFinite(size.max) && size.max >= (size.min ?? 0)) && (size.resizable === undefined || typeof size.resizable === "boolean") }
function validPanelDefinition(panel: DockPanelDefinition): boolean {
  if (!panel || typeof panel.id !== "string" || !panel.id) return false
  for (const [min, max] of [[panel.minWidth, panel.maxWidth], [panel.minHeight, panel.maxHeight]]) if (min !== undefined && (!Number.isFinite(min) || min < 0) || max !== undefined && (!Number.isFinite(max) || max < 0) || min !== undefined && max !== undefined && max < min) return false
  if (panel.allowedDockPositions?.some(position => !validDockPosition(position)) || panel.allowedTargetGroupIds?.some(id => typeof id !== "string" || id.length === 0)) return false
  return [panel.title, panel.type, panel.icon, panel.accessibleLabel].every(value => value === undefined || typeof value === "string") && [panel.closable, panel.movable, panel.collapsible, panel.maximizable, panel.dirty, panel.disabled].every(value => value === undefined || typeof value === "boolean")
}
function freezePanelDefinition(panel: DockPanelDefinition): DockPanelDefinition { return Object.freeze({ ...panel, ...(panel.allowedDockPositions ? { allowedDockPositions: Object.freeze([...panel.allowedDockPositions]) } : {}), ...(panel.allowedTargetGroupIds ? { allowedTargetGroupIds: Object.freeze([...panel.allowedTargetGroupIds]) } : {}) }) }
function validDockPosition(position: unknown): position is "center" | "left" | "right" | "top" | "bottom" { return position === "center" || position === "left" || position === "right" || position === "top" || position === "bottom" }
function isLayout(value: unknown): value is DockLayout { return !!value && typeof value === "object" && "version" in value && "root" in value }
function freezeLayout(layout: DockLayout): DockLayout { const freeze = (n: DockLayoutNode | null): DockLayoutNode | null => n?.type === "split" ? Object.freeze({ ...n, children: Object.freeze(n.children.map(freeze).filter((c): c is DockLayoutNode => c !== null)), sizes: Object.freeze(n.sizes.map(s => Object.freeze({ ...s }))) }) : n ? Object.freeze({ ...n, panelIds: Object.freeze([...n.panelIds]), ...(n.allowedDockPositions ? { allowedDockPositions: Object.freeze([...n.allowedDockPositions]) } : {}) }) : null; return Object.freeze({ version: 1, root: freeze(layout.root) }) }
function findNode(node: DockLayoutNode | null, id: string): DockLayoutNode | null { if (!node) return null; if (node.id === id) return node; if (node.type === "split") for (const child of node.children) { const found = findNode(child, id); if (found) return found }; return null }
function findResolved(nodes: readonly DockResolvedNode[], id: string): DockResolvedNode | null { for (const node of nodes) { if (node.id === id) return node; if (node.children) { const found = findResolved(node.children, id); if (found) return found } }; return null }
function findPanel(node: DockLayoutNode | null, id: string): DockTabGroupNode | null { if (!node) return null; if (node.type === "tabs") return node.panelIds.includes(id) ? node : null; for (const child of node.children) { const found = findPanel(child, id); if (found) return found }; return null }
function firstTabs(node: DockLayoutNode | null): DockTabGroupNode | null { if (!node) return null; if (node.type === "tabs") return node; for (const child of node.children) { const found = firstTabs(child); if (found) return found }; return null }
function findParent(node: DockLayoutNode | null, id: string): DockSplitNode | null { if (!node || node.type !== "split") return null; if (node.children.some(child => child.id === id)) return node; for (const child of node.children) { const found = findParent(child, id); if (found) return found }; return null }
function mapNode(node: DockLayoutNode | null, id: string, update: (node: DockLayoutNode) => DockLayoutNode): DockLayoutNode | null { if (!node) return null; if (node.id === id) return update(node); if (node.type === "split") return { ...node, children: node.children.map(child => mapNode(child, id, update) ?? child) }; return node }
function replaceNode(node: DockLayoutNode | null, id: string, replacement: DockLayoutNode | null): DockLayoutNode | null {
  if (!node) return null
  if (node.id === id) return replacement
  if (node.type !== "split") return node
  const children: DockLayoutNode[] = [], sizes: DockSizeSpec[] = []
  node.children.forEach((child, index) => { const next = replaceNode(child, id, replacement); if (next) { children.push(next); sizes.push(node.sizes[index]!) } })
  return { ...node, children, sizes }
}
function uniqueId(root: DockLayoutNode | null, base: string): string { let id = base, i = 1; while (findNode(root, id)) id = `${base}-${i++}`; return id }
function same(a: unknown, b: unknown): boolean { return JSON.stringify(a) === JSON.stringify(b) }
function safeRect(rect: DockRect): DockRect { return { x: Number.isFinite(rect.x) ? rect.x : 0, y: Number.isFinite(rect.y) ? rect.y : 0, width: Number.isFinite(rect.width) ? Math.max(0, rect.width) : 0, height: Number.isFinite(rect.height) ? Math.max(0, rect.height) : 0 } }
function safeSplitter(value: number): number { return Number.isFinite(value) ? Math.max(0, value) : 0 }
function freezeResolved(nodes: readonly DockResolvedNode[]): readonly DockResolvedNode[] {
  return Object.freeze(nodes.map(node => Object.freeze({ ...node, rect: Object.freeze({ ...node.rect }), ...(node.children ? { children: freezeResolved(node.children) } : {}), ...(node.constraints ? { constraints: Object.freeze({ ...node.constraints }) } : {}), ...(node.crossConstraints ? { crossConstraints: Object.freeze({ ...node.crossConstraints }) } : {}) })))
}

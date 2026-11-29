export type DockAxis = "x" | "y"
export type DockPosition = "center" | "left" | "right" | "top" | "bottom"
/** `fixed.value` is a preferred pixel size; `flex.value` is a unitless weight for remaining space. */
export type DockSizeSpec = Readonly<{ mode: "fixed" | "flex"; value: number; min?: number; max?: number; resizable?: boolean }>
export type DockPanelDefinition = Readonly<{
  id: string
  type?: string
  title?: string
  icon?: string
  accessibleLabel?: string
  dirty?: boolean
  disabled?: boolean
  minWidth?: number
  minHeight?: number
  maxWidth?: number
  maxHeight?: number
  closable?: boolean
  movable?: boolean
  collapsible?: boolean
  maximizable?: boolean
  /** Positions accepted when this registered panel is moved. Defaults to all positions. */
  allowedDockPositions?: readonly DockPosition[]
  /** Optional stable IDs of eligible destination groups. Defaults to all groups. */
  allowedTargetGroupIds?: readonly string[]
}>
export type DockTabGroupNode = Readonly<{
  id: string
  type: "tabs"
  panelIds: readonly string[]
  activePanelId: string | null
  acceptsPanels?: boolean
  allowedDockPositions?: readonly DockPosition[]
  /** Overrides the Dockview component's showGroupHeaders default for this group. */
  showHeader?: boolean
}>
export type DockSplitNode = Readonly<{ id: string; type: "split"; axis: DockAxis; children: readonly DockLayoutNode[]; sizes: readonly DockSizeSpec[] }>
export type DockLayoutNode = DockTabGroupNode | DockSplitNode
export type DockLayout = Readonly<{ version: 1; root: DockLayoutNode | null }>
export type DockCollapsedRegion = Readonly<{ nodeId: string; size: number }>
export type DockSerializedState = Readonly<{ version: 2; layout: DockLayout; collapsedRegions: readonly DockCollapsedRegion[] }>
export type DockRect = Readonly<{ x: number; y: number; width: number; height: number }>
export type DockConstraintStatus = Readonly<{ feasible: boolean; conflict: boolean; available: number; minimum: number; maximum: number | null; unused: number; compressed: number }>
export type DockResolvedNode = Readonly<{ id: string; type: "tabs" | "split"; rect: DockRect; visible?: boolean; collapsed?: boolean; maximized?: boolean; children?: readonly DockResolvedNode[]; constraints?: DockConstraintStatus; crossConstraints?: DockConstraintStatus }>
export type DockCommand =
  | { type: "collapseRegion"; nodeId: string; size?: number }
  | { type: "expandRegion"; nodeId: string }
  | { type: "maximizeGroup"; groupId: string }
  | { type: "restorePresentation" }
  | { type: "openPanel"; panelId: string; groupId?: string }
  | { type: "closePanel"; panelId: string }
  | { type: "activatePanel"; panelId: string }
  | { type: "reorderPanel"; panelId: string; index: number }
  | { type: "dockPanel"; panelId: string; targetGroupId: string; position: DockPosition; insertionIndex?: number }
  | { type: "resizeSplit"; splitId: string; sizes: readonly number[] }
  | { type: "setPreferredSize"; splitId: string; childIndex: number; size: DockSizeSpec }
  | { type: "resizeChild"; splitId: string; childIndex: number; size: number }
  | { type: "equalizeSplit"; splitId: string }
  | { type: "resetSplit"; splitId: string }
  | { type: "replaceLayout"; layout: DockLayout }
export type DockCommandResult = Readonly<{ status: "committed" | "unchanged" | "rejected"; reason?: string }>
export type DockPresentationState = Readonly<{ maximizedGroupId: string | null; collapsedRegions: readonly DockCollapsedRegion[] }>
export type DockSnapshot = Readonly<{ layout: DockLayout; presentation: DockPresentationState; maximizedGroupId: string | null; collapsedRegions: readonly DockCollapsedRegion[]; panels: readonly DockPanelDefinition[] }>
export type DockResizeCandidate = Readonly<{ revision: number; layout: DockLayout; resolved: readonly DockResolvedNode[]; command: DockCommandResult }>
export type DockCandidate = Readonly<{
  revision: number
  command: Extract<DockCommand, { type: "dockPanel" }>
  layout: DockLayout
  resolved: readonly DockResolvedNode[]
  result: DockCommandResult
  targetGroupId: string
  panelGroupId: string | null
  diagnostics: readonly DockConstraintStatus[]
}>

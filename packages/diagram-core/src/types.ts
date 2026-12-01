export type DiagramId = string

export type DiagramEntityKind = "node" | "edge" | "text" | "shape" | "port" | "junction" | "group" | "table"
export type DiagramHitKind = DiagramEntityKind | "guide"

export type DiagramLayerRole = "background" | "normal" | "foreground"

export type DiagramMetadata = Readonly<Record<string, unknown> & {
  locked?: boolean
  readOnly?: boolean
  nonDeletable?: boolean
  layer?: string
  layerRole?: DiagramLayerRole
}>

export type DiagramPoint = Readonly<{
  x: number
  y: number
}>

/** Persistent axis guide in world coordinates. `x` is vertical, `y` is horizontal. */
export type DiagramGuide = Readonly<{ id: DiagramId; axis: "x" | "y"; position: number; visible?: boolean; locked?: boolean }>
export type DiagramRulerUnit = "px" | "mm" | "cm" | "in"
export type DiagramRulerTick = Readonly<{ world: number; value: number; label: string; major: boolean }>
export type DiagramRulerTickOptions = Readonly<{ start: number; end: number; zoom: number; origin?: number; unit?: DiagramRulerUnit; worldUnitsPerUnit?: number; targetTickPx?: number; labelEveryTick?: boolean; minimumTickStep?: number }>

/** Pivot coordinates in an object's untransformed local coordinate plane. */
export type TransformOrigin = Readonly<{ mode: "relative"; x: number; y: number }> | Readonly<{ mode: "absolute"; x: number; y: number }>

export type DiagramVisualStyle = Readonly<{
  fill?: string
  stroke?: string
  strokeWidth?: number
  strokeDasharray?: string
  fillRule?: "nonzero" | "evenodd"
  color?: string
  fontFamily?: string
  fontSize?: number
  fontWeight?: string | number
  fontStyle?: string
}>
export type DiagramResolvedStyle = DiagramVisualStyle

/** Font measurement for one candidate text line. Width and vertical metrics are in diagram document units. */
export type DiagramTextMeasurement = Readonly<{ width: number; lineHeight: number; ascent?: number; descent?: number }>
/** Provider identity and revision participate in resolved Table layout caching. Increment revision when fonts or measurement behavior change. */
export type DiagramTextMeasurementProvider = Readonly<{
  revision: string | number
  measureText: (text: string, style: DiagramVisualStyle) => DiagramTextMeasurement
  subscribe?: (listener: () => void) => (() => void)
}>

/** Read-only displayed text. Table cell IDs are scoped by table ID; only active logical anchors are resolved. */
export type DiagramContentOverrides = Readonly<{
  textByEntityId?: ReadonlyMap<DiagramId, string>
  textByTableCellId?: ReadonlyMap<DiagramId, ReadonlyMap<DiagramId, string>>
}>

export type DiagramPathSegment = Readonly<{ kind: "line"; start: DiagramPoint; end: DiagramPoint }>
  | Readonly<{ kind: "arc"; center: DiagramPoint; radius: number; startAngle: number; sweepAngle: number }>
  | Readonly<{ kind: "cubic"; start: DiagramPoint; control1: DiagramPoint; control2: DiagramPoint; end: DiagramPoint }>
export type DiagramPathContour = Readonly<{ segments: ReadonlyArray<DiagramPathSegment>; closed?: boolean; hole?: boolean; name?: string }>

/** Horizontal reflects X (left/right); vertical reflects Y (top/bottom). */
export type DiagramFlipAxis = "horizontal" | "vertical"

export type DiagramRect = Readonly<{
  x: number
  y: number
  width: number
  height: number
}>

export type DiagramViewport = Readonly<{
  x: number
  y: number
  width: number
  height: number
  zoom: number
}>

/** World-space rectangle allowed for the visible viewport, expanded by an optional world-unit margin. */
export type DiagramViewportConstraints = Readonly<{
  bounds: DiagramRect
  margin?: number
}>

export type DiagramSelection = Readonly<{
  ids: ReadonlyArray<DiagramId>
  primaryId: DiagramId | null
}>

export type DiagramEntityBase = Readonly<{
  id: DiagramId
  metadata?: DiagramMetadata
  /** Typed presentation fields override legacy equivalents in metadata. */
  visualStyle?: DiagramVisualStyle
}>

export type DiagramTransformable = Readonly<{
  transformOrigin?: TransformOrigin
  /** Parent-local translation separated from intrinsic geometry; Core uses it for lossless reparenting. */
  parentOffset?: DiagramPoint
}>

export type DiagramNode = DiagramEntityBase & DiagramTransformable & Readonly<{
  kind: "node"
  x: number
  y: number
  width: number
  height: number
  rotation?: number
  flipX?: boolean
  flipY?: boolean
  portIds?: ReadonlyArray<DiagramId>
}>

/** A host-local point is measured from the host's unrotated top-left and scales with it on resize. */
export type DiagramPortAnchor = Readonly<{ kind: "local"; x: number; y: number }>
  /** Vertex indices address DiagramShape.points, or the implicit endpoints of a line shape. */
  | Readonly<{ kind: "vertex"; index: number }>
  /** Normalized arc-length position on a connector's currently resolved route. */
  | Readonly<{ kind: "route"; fraction: number }>

export type DiagramPortHost = Readonly<{ hostId: DiagramId; anchor: DiagramPortAnchor }>
export type DiagramPortDirection = DiagramCardinalDirection | "auto" | "any"
export type DiagramPort = DiagramEntityBase & Readonly<{ kind: "port"; radius?: number; /** Host-local outward direction. Omitted legacy values remain unrestricted. */ direction?: DiagramPortDirection }> & (
  /** Legacy node ports keep their existing node-local x/y contract. */
  Readonly<{ nodeId: DiagramId; x: number; y: number; hostId?: never; anchor?: never }>
  | DiagramPortHost & Readonly<{ nodeId?: never; x?: never; y?: never }>
)

export type DiagramPortRemap = DiagramPortHost

export type DiagramEdgeEndpoint =
  | Readonly<{ kind: "point"; point: DiagramPoint }>
  | Readonly<{ kind: "node"; nodeId: DiagramId }>
  | Readonly<{ kind: "port"; portId: DiagramId }>
  | Readonly<{ kind: "junction"; junctionId: DiagramId }>

/** A stable topological connection hosted at a normalized position on a connector route. */
export type DiagramJunction = DiagramEntityBase & Readonly<{
  kind: "junction"
  hostEdgeId: DiagramId
  /** Route anchors preserve normalized arc-length behavior for existing diagrams; fixed anchors pin an explicit world-space point. */
  anchor: Readonly<{ kind: "route"; fraction: number }> | Readonly<{ kind: "fixed"; point: DiagramPoint }>
}>

export type DiagramEdge = DiagramEntityBase & DiagramTransformable & Readonly<{
  kind: "edge"
  source: DiagramEdgeEndpoint
  target: DiagramEdgeEndpoint
  points?: ReadonlyArray<DiagramPoint>
  /** Cumulative rotation applied to a free edge route; omitted for legacy/unrotated edges. */
  rotation?: number
  /** Omitted legacy edges keep their stored route fixed. Auto routes are derived from endpoints, waypoints, and scene obstacles. */
  routing?: DiagramEdgeRouting
}>

export type DiagramText = DiagramEntityBase & DiagramTransformable & Readonly<{
  kind: "text"
  x: number
  y: number
  text: string
  width?: number
  height?: number
  fontSize?: number
  rotation?: number
  flipX?: boolean
  flipY?: boolean
  /** Controls how this text's glyphs respond to its rotation and reflection. Omitted means `inherit`. */
  orientationPolicy?: TextOrientationPolicy
}>

/** Glyph orientation relative to the text object's transformed document-space anchor. */
export type TextOrientationPolicy = "inherit" | "keep-readable" | "keep-horizontal"

export type DiagramShape = DiagramEntityBase & DiagramTransformable & Readonly<{
  kind: "shape"
  x: number
  y: number
  width: number
  height: number
  rotation?: number
  flipX?: boolean
  flipY?: boolean
  /** Rectangle-only corner radius in world units; omitted means zero. */
  cornerRadius?: number
  /** Optional local-coordinate vertices for a free polyline shape. Never creates connectivity. */
  points?: ReadonlyArray<DiagramPoint>
  /** Exact line, circular-arc, and cubic contours in shape-local coordinates. `closed` adds an implicit final segment; `hole` marks a closed interior contour. */
  pathContours?: ReadonlyArray<DiagramPathContour>
  shape: "rect" | "ellipse" | "line" | string
}>

/** Input to `createPath`; use exactly one non-empty representation. Coordinates are world-space and become local to the stored DiagramShape. */
export type DiagramPath = DiagramEntityBase & DiagramTransformable & Readonly<{ kind: "path"; points?: ReadonlyArray<DiagramPoint>; contours?: ReadonlyArray<DiagramPathContour>; metadata?: DiagramMetadata }>

export type DiagramTableHorizontalAlignment = "left" | "center" | "right"
export type DiagramTableVerticalAlignment = "top" | "middle" | "bottom"
export type DiagramTableLineStyle = "solid" | "dashed" | "dotted"
export type DiagramTableCellPadding = Readonly<{ top: number; right: number; bottom: number; left: number }>
export type DiagramTableCellBorderSide = "top" | "right" | "bottom" | "left"
export type DiagramTableCellOverflow = "clip" | "visible" | "wrap"
/** An explicit side border. `visible: false` suppresses the shared boundary. */
export type DiagramTableCellBorder = Readonly<{ visible: boolean; stroke?: Partial<DiagramTableStroke> }>
export type DiagramTableBorderPreset = "all" | "outside" | "inside" | "top" | "right" | "bottom" | "left" | "none" | "reset"
export type DiagramTableCellStyle = Readonly<{
  /** `null` explicitly clears an inherited background. */
  background?: string | null
  padding?: Partial<DiagramTableCellPadding>
  text?: DiagramVisualStyle
  borders?: Partial<Record<DiagramTableCellBorderSide, DiagramTableCellBorder>>
  overflow?: DiagramTableCellOverflow
}>
export type DiagramTableCell = Readonly<{
  /** Stable cell identity. Omitted only for legacy/input cells; Core assigns one when normalizing. */
  id?: DiagramId
  text: string
  horizontalAlign?: DiagramTableHorizontalAlignment
  verticalAlign?: DiagramTableVerticalAlignment
  metadata?: DiagramMetadata
  style?: DiagramTableCellStyle
}>
export type DiagramTableMerge = Readonly<{ anchorCellId: DiagramId; rowSpan: number; columnSpan: number }>
export type DiagramTableStroke = Readonly<{ color: string; width: number; style: DiagramTableLineStyle }>
export type DiagramTableStyle = Readonly<{
  grid: Readonly<{ visible: boolean; stroke: DiagramTableStroke }>
  border: Readonly<{ visible: boolean; stroke: DiagramTableStroke; radius: number }>
  cellPadding?: number
  background?: string | null
  text?: DiagramVisualStyle
  overflow?: DiagramTableCellOverflow
}>
export type DiagramTableStyleUpdate = Readonly<{
  grid?: Readonly<{ visible?: boolean; stroke?: Partial<DiagramTableStroke> }>
  border?: Readonly<{ visible?: boolean; stroke?: Partial<DiagramTableStroke>; radius?: number }>
  cellPadding?: number
  background?: string | null
  text?: DiagramVisualStyle
  overflow?: DiagramTableCellOverflow
}>
export type DiagramTableHeader = Readonly<{
  text: string
  /** Header band height in world units; it extends above the grid. */
  height: number
  horizontalAlign?: DiagramTableHorizontalAlignment
  verticalAlign?: DiagramTableVerticalAlignment
}>
export type DiagramTable = DiagramEntityBase & DiagramTransformable & Readonly<{
  kind: "table"
  x: number
  y: number
  width: number
  height: number
  rowCount: number
  columnCount: number
  cells?: ReadonlyArray<ReadonlyArray<DiagramTableCell>>
  /** Rectangular spans anchored by stable cell ID; covered matrix cells remain present but are not independently visible. */
  merges?: ReadonlyArray<DiagramTableMerge>
  rowHeights?: ReadonlyArray<number>
  columnWidths?: ReadonlyArray<number>
  defaultCell?: DiagramTableCell
  style?: DiagramTableStyle
  /** Optional title band above the grid. rowCount and height continue to describe data rows only. */
  header?: DiagramTableHeader
  rotation?: number
  flipX?: boolean
  flipY?: boolean
}>
export type DiagramTableCellPosition = Readonly<{ row: number; column: number }>

export type DiagramGroup = DiagramEntityBase & DiagramTransformable & Readonly<{
  kind: "group"
  childIds: ReadonlyArray<DiagramId>
  /** Translation in the owning parent coordinate space. Missing values are accepted only for legacy documents. */
  x?: number
  y?: number
  /** Retained local rotation in degrees. */
  rotation?: number
  flipX?: boolean
  flipY?: boolean
}>

export type DiagramEntities = Readonly<{
  nodesById: ReadonlyMap<DiagramId, DiagramNode>
  edgesById: ReadonlyMap<DiagramId, DiagramEdge>
  textsById: ReadonlyMap<DiagramId, DiagramText>
  shapesById: ReadonlyMap<DiagramId, DiagramShape>
  portsById: ReadonlyMap<DiagramId, DiagramPort>
  junctionsById: ReadonlyMap<DiagramId, DiagramJunction>
  groupsById: ReadonlyMap<DiagramId, DiagramGroup>
  tablesById: ReadonlyMap<DiagramId, DiagramTable>
}>

export type DiagramOrder = Readonly<{
  nodeIds: ReadonlyArray<DiagramId>
  edgeIds: ReadonlyArray<DiagramId>
  textIds: ReadonlyArray<DiagramId>
  shapeIds: ReadonlyArray<DiagramId>
  groupIds: ReadonlyArray<DiagramId>
  tableIds: ReadonlyArray<DiagramId>
}>

export type DiagramScene = Readonly<{
  entities: DiagramEntities
  order: DiagramOrder
  selection: DiagramSelection
  viewport: DiagramViewport
  guides: ReadonlyMap<DiagramId, DiagramGuide>
  revision: number
}>

export type DiagramClipboard = SerializedDiagramScene

export type DiagramResizeEntry = Readonly<{
  id: DiagramId
  x?: number
  y?: number
  width?: number
  height?: number
}>

export type DiagramRotateEntry = Readonly<{
  id: DiagramId
  rotation: number
}>
export type DiagramGridSnapOptions = Readonly<{ gridSize?: number; strictGrid?: boolean }>

export type DiagramAlignEdge = "left" | "centerX" | "right" | "top" | "centerY" | "bottom"

export type DiagramKeyboardCommand =
  | "nudge-left"
  | "nudge-right"
  | "nudge-up"
  | "nudge-down"
  | "delete"
  | "escape"
  | "undo"
  | "redo"

export type DiagramKeyboardOptions = Readonly<{
  shiftKey?: boolean
  step?: number
  largeStep?: number
}>

export type DiagramDiagnostics = Readonly<{
  revision: number
  visibleQueryCount: number
  entityQueryCount: number
  hitTestCount: number
  snapCandidateQueryCount: number
  snapCandidateCount: number
  geometryRecomputeCount: number
  spatialIndexRebuildCount: number
  spatialIndexUpdateCount: number
  dependencyIndexRebuildCount: number
  lastCommandMs: number
  undoDepth: number
  redoDepth: number
}>

export type DiagramRenderOrderOptions = Readonly<{
  includePorts?: boolean
}>

export type DiagramQueryBoundsMode = "intersects" | "contains"

export type DiagramQueryOptions = Readonly<{
  kinds?: ReadonlyArray<DiagramEntityKind>
  bounds?: DiagramRect
  boundsMode?: DiagramQueryBoundsMode
  text?: string
  metadata?: Readonly<Record<string, unknown>>
  includePorts?: boolean
  limit?: number
}>

export type DiagramSceneInput = Readonly<{
  nodes?: ReadonlyArray<DiagramNode>
  edges?: ReadonlyArray<DiagramEdge>
  texts?: ReadonlyArray<DiagramText>
  shapes?: ReadonlyArray<DiagramShape>
  ports?: ReadonlyArray<DiagramPort>
  junctions?: ReadonlyArray<DiagramJunction>
  groups?: ReadonlyArray<DiagramGroup>
  tables?: ReadonlyArray<DiagramTable>
  guides?: ReadonlyArray<DiagramGuide>
  selection?: Partial<DiagramSelection>
  viewport?: Partial<DiagramViewport>
}>

export type DiagramHistoryOptions = Readonly<{
  /** Maximum number of undo entries retained. Infinity keeps the legacy unbounded policy. */
  maxEntries?: number
}>

export type DiagramEngineOptions = Readonly<{
  history?: DiagramHistoryOptions
}>

export type SerializedDiagramScene = Readonly<{
  nodes: ReadonlyArray<DiagramNode>
  edges: ReadonlyArray<DiagramEdge>
  texts: ReadonlyArray<DiagramText>
  shapes: ReadonlyArray<DiagramShape>
  ports: ReadonlyArray<DiagramPort>
  junctions?: ReadonlyArray<DiagramJunction>
  groups?: ReadonlyArray<DiagramGroup>
  tables?: ReadonlyArray<DiagramTable>
  guides?: ReadonlyArray<DiagramGuide>
  selection: DiagramSelection
  viewport: DiagramViewport
}>

export type DiagramDocument = Readonly<{
  format: "affino-diagram"
  version: 1
  content: Readonly<Omit<SerializedDiagramScene, "selection" | "viewport">>
  view?: Readonly<{ viewport?: DiagramViewport; selection?: DiagramSelection }>
}>

export type DiagramGeometry = Readonly<{
  id: DiagramId
  kind: DiagramEntityKind
  bounds: DiagramRect
  hitBounds: DiagramRect
  unrotatedBounds?: DiagramRect
  corners?: ReadonlyArray<DiagramPoint>
  rotation?: number
  flipX?: boolean
  flipY?: boolean
  cornerRadius?: number
  path?: ReadonlyArray<DiagramPoint>
  pathContours?: ReadonlyArray<DiagramPathContour>
  point?: DiagramPoint
  /** Present for port geometry; the point's resolved world position is `point`. */
  hostId?: DiagramId
  anchor?: DiagramPortAnchor
  style?: DiagramResolvedStyle
  /** Resolved pivot in document coordinates, before the object's own rotation/reflection. */
  transformOrigin?: DiagramPoint
  /** Resolved pivot in the object's local parent coordinate space for hierarchical renderers. */
  localTransformOrigin?: DiagramPoint
  /** Ancestor transform for flat renderers; excludes this entity's own rotation/reflection. */
  parentTransform?: DiagramAffineTransform
}>

/** Column-vector affine transform: x'=a*x+c*y+e, y'=b*x+d*y+f. */
export type DiagramAffineTransform = Readonly<{ a: number; b: number; c: number; d: number; e: number; f: number }>

/** Transient rendering settings for connectors. Values are world units and are never serialized. */
export type DiagramConnectorRenderOptions = Readonly<{
  /** Radius used to round route corners. Omit or pass 0 to preserve straight segments. */
  cornerRadius?: number
  /** Add a bridge to the higher-render-order connector at strict unconnected crossings. */
  crossingBridge?: Readonly<{ radius?: number }>
  /** Marker shown at explicit junctions; defaults to a filled dot. */
  junctionAppearance?: "filled-dot" | "none"
  junctionRadius?: number
}>

export type DiagramConnectorPathCommand =
  | Readonly<{ kind: "moveTo"; point: DiagramPoint }>
  | Readonly<{ kind: "lineTo"; point: DiagramPoint }>
  | Readonly<{ kind: "quadraticTo"; control: DiagramPoint; point: DiagramPoint }>
  | Readonly<{ kind: "cubicTo"; control1: DiagramPoint; control2: DiagramPoint; point: DiagramPoint }>

export type DiagramConnectorBridge = Readonly<{ point: DiagramPoint; overId: DiagramId; underId: DiagramId; radius: number }>

export type DiagramConnectorRenderGeometry = Readonly<{
  id: DiagramId
  style?: DiagramResolvedStyle
  commands: ReadonlyArray<DiagramConnectorPathCommand>
  bridges: ReadonlyArray<DiagramConnectorBridge>
  junctions: ReadonlyArray<DiagramJunctionRenderGeometry>
}>
export type DiagramJunctionRenderGeometry = Readonly<{ id: DiagramId; hostEdgeId: DiagramId; point: DiagramPoint; appearance: "filled-dot" | "none"; radius: number }>

export type DiagramHitTestOptions = Readonly<{
  kinds?: ReadonlyArray<DiagramHitKind>
  /** Restrict hits to these IDs. Useful for scoped editing without consumer-side hit testing. */
  includeIds?: ReadonlySet<DiagramId>
  radius?: number
}>

export type DiagramHit = Readonly<{
  id: DiagramId
  kind: DiagramHitKind
  distance: number
}>

export type DiagramChange = Readonly<{
  revision: number
  documentRevision: number
  changedIds: ReadonlySet<DiagramId>
  invalidatedIds: ReadonlySet<DiagramId>
}>

export type DiagramSubscriber = (scene: DiagramScene, change: DiagramChange) => void

export type DiagramCommand =
  | Readonly<{ type: "createNode"; node: DiagramNode; historyKey?: string }>
  | Readonly<{ type: "createShape"; shape: DiagramShape; historyKey?: string }>
  | Readonly<{ type: "createPath"; path: DiagramPath; historyKey?: string }>
  | Readonly<{ type: "createArc"; id: DiagramId; start: DiagramPoint; through: DiagramPoint; end: DiagramPoint; metadata?: DiagramMetadata; historyKey?: string }>
  | Readonly<{ type: "updateShapePath"; id: DiagramId; points?: ReadonlyArray<DiagramPoint>; pathContours?: ReadonlyArray<DiagramPathContour>; /** Treat the supplied path representation as world-space and canonicalize the resulting shape without rotation/flips. Exactly one of points/pathContours is required. */ worldSpace?: boolean; portRemaps?: Readonly<Record<DiagramId, DiagramPortRemap>>; historyKey?: string }>
  | Readonly<{ type: "insertPathVertex"; id: DiagramId; index: number; point: DiagramPoint; portRemaps?: Readonly<Record<DiagramId, DiagramPortRemap>>; historyKey?: string }>
  | Readonly<{ type: "movePathVertex"; id: DiagramId; index: number; point: DiagramPoint; portRemaps?: Readonly<Record<DiagramId, DiagramPortRemap>>; historyKey?: string }>
  | Readonly<{ type: "removePathVertex"; id: DiagramId; index: number; portRemaps?: Readonly<Record<DiagramId, DiagramPortRemap>>; historyKey?: string }>
  | Readonly<{ type: "updateShape"; id: DiagramId; cornerRadius: number; historyKey?: string }>
  | Readonly<{ type: "setTransformOrigin"; id: DiagramId; transformOrigin: TransformOrigin | null; preserveWorldGeometry?: boolean; historyKey?: string }>
  | Readonly<{ type: "createTable"; table: DiagramTable; historyKey?: string }>
  | Readonly<{ type: "mergeTableCells"; id: DiagramId; startRow: number; endRow: number; startColumn: number; endColumn: number; contentPolicy?: "reject-non-empty" | "keep-anchor"; historyKey?: string }>
  | Readonly<{ type: "unmergeTableCell"; id: DiagramId; row: number; column: number; historyKey?: string }>
  | Readonly<{ type: "insertTableRow"; id: DiagramId; index: number; cells?: ReadonlyArray<DiagramTableCell>; historyKey?: string }>
  | Readonly<{ type: "deleteTableRow"; id: DiagramId; index: number; historyKey?: string }>
  | Readonly<{ type: "insertTableColumn"; id: DiagramId; index: number; cells?: ReadonlyArray<DiagramTableCell>; historyKey?: string }>
  | Readonly<{ type: "deleteTableColumn"; id: DiagramId; index: number; historyKey?: string }>
  | Readonly<{ type: "resizeTableRow"; id: DiagramId; index: number; height: number; policy?: "flexible" | "fixed"; historyKey?: string }>
  | Readonly<{ type: "resizeTableColumn"; id: DiagramId; index: number; width: number; policy?: "flexible" | "fixed"; historyKey?: string }>
  | Readonly<{ type: "setTableSize"; id: DiagramId; width?: number; height?: number; distribution?: "proportional"; historyKey?: string }>
  | Readonly<{ type: "updateTableCell"; id: DiagramId; row: number; column: number; cell: Partial<DiagramTableCell>; historyKey?: string }>
  | Readonly<{ type: "updateTableCellRange"; id: DiagramId; startRow: number; endRow: number; startColumn: number; endColumn: number; cell: Partial<DiagramTableCell>; historyKey?: string }>
  | Readonly<{ type: "setTableCellBorders"; id: DiagramId; startRow: number; endRow: number; startColumn: number; endColumn: number; preset: DiagramTableBorderPreset; border?: DiagramTableCellBorder; historyKey?: string }>
  | Readonly<{ type: "updateTableStyle"; id: DiagramId; style: DiagramTableStyleUpdate; historyKey?: string }>
  | Readonly<{ type: "updateTableHeader"; id: DiagramId; header: DiagramTableHeader | null; historyKey?: string }>
  | Readonly<{ type: "groupEntities"; id: DiagramId; ids?: ReadonlyArray<DiagramId>; transformOrigin?: TransformOrigin; historyKey?: string }>
  | Readonly<{ type: "ungroupEntities"; ids: ReadonlyArray<DiagramId>; portRemaps?: Readonly<Record<DiagramId, DiagramPortRemap>>; historyKey?: string }>
  | Readonly<{ type: "reparentEntity"; id: DiagramId; parentId: DiagramId | null; historyKey?: string }>
  | Readonly<{ type: "createPort"; port: DiagramPort; historyKey?: string }>
  | Readonly<{ type: "setPortAnchor"; id: DiagramId; anchor: DiagramPortAnchor; historyKey?: string }>
  | Readonly<{ type: "setPortDirection"; id: DiagramId; direction: DiagramPortDirection | undefined; historyKey?: string }>
  | Readonly<{ type: "createJunction"; junction: DiagramJunction; historyKey?: string }>
  | Readonly<{ type: "updateJunction"; id: DiagramId; anchor: DiagramJunction["anchor"]; historyKey?: string }>
  | Readonly<{ type: "createGuide"; guide: DiagramGuide; historyKey?: string }>
  | Readonly<{ type: "updateGuide"; id: DiagramId; guide: Partial<Omit<DiagramGuide, "id">>; historyKey?: string }>
  | Readonly<{ type: "deleteGuide"; id: DiagramId; historyKey?: string }>
  | Readonly<{ type: "deleteEntities"; ids: ReadonlyArray<DiagramId>; historyKey?: string }>
  | Readonly<{ type: "reconnectEdgeEndpoint"; id: DiagramId; endpoint: "source" | "target"; connection: DiagramEdgeEndpoint; historyKey?: string }>
  | Readonly<{ type: "updateEntities"; updates: ReadonlyArray<DiagramEntityUpdate>; historyKey?: string }>
  | Readonly<{ type: "moveEntities"; ids: ReadonlyArray<DiagramId>; delta: DiagramPoint; snap?: DiagramGridSnapOptions; historyKey?: string }>
  | Readonly<{ type: "moveNode"; id: DiagramId; delta: DiagramPoint; historyKey?: string }>
  | Readonly<{ type: "moveEdgeEndpoint"; id: DiagramId; endpoint: "source" | "target"; point: DiagramPoint; historyKey?: string }>
  | Readonly<{ type: "setEdgeRoute"; id: DiagramId; points: ReadonlyArray<DiagramPoint>; historyKey?: string }>
  | Readonly<{ type: "insertEdgeWaypoint"; id: DiagramId; index: number; point: DiagramPoint; historyKey?: string }>
  | Readonly<{ type: "moveEdgeWaypoint"; id: DiagramId; index: number; point: DiagramPoint; historyKey?: string }>
  | Readonly<{ type: "removeEdgeWaypoint"; id: DiagramId; index: number; historyKey?: string }>
  | Readonly<{ type: "updateEdgeRouting"; id: DiagramId; routing: DiagramEdgeRouting; historyKey?: string }>
  | Readonly<{ type: "createEdge"; edge: DiagramEdge; historyKey?: string }>
  | Readonly<{ type: "deleteSelection"; historyKey?: string }>
  | Readonly<{ type: "duplicateSelection"; offset?: DiagramPoint; historyKey?: string }>
  | Readonly<{ type: "pasteClipboard"; clipboard: DiagramClipboard; offset?: DiagramPoint; historyKey?: string }>
  | Readonly<{ type: "resizeEntities"; entries: ReadonlyArray<DiagramResizeEntry>; snap?: DiagramGridSnapOptions; historyKey?: string }>
  | Readonly<{ type: "rotateEntities"; entries: ReadonlyArray<DiagramRotateEntry>; snap?: DiagramGridSnapOptions; historyKey?: string }>
  | Readonly<{ type: "flipEntities"; ids?: ReadonlyArray<DiagramId>; axis: DiagramFlipAxis; historyKey?: string }>
  | Readonly<{ type: "alignEntities"; ids: ReadonlyArray<DiagramId>; edge: DiagramAlignEdge; historyKey?: string }>
  | Readonly<{ type: "bringForward"; ids: ReadonlyArray<DiagramId>; historyKey?: string }>
  | Readonly<{ type: "sendBackward"; ids: ReadonlyArray<DiagramId>; historyKey?: string }>
  | Readonly<{ type: "bringToFront"; ids: ReadonlyArray<DiagramId>; historyKey?: string }>
  | Readonly<{ type: "sendToBack"; ids: ReadonlyArray<DiagramId>; historyKey?: string }>
  | Readonly<{ type: "setLayer"; ids: ReadonlyArray<DiagramId>; layer?: string; layerRole?: DiagramLayerRole; historyKey?: string }>
  | Readonly<{ type: "setEntityMetadata"; id: DiagramId; metadata?: DiagramMetadata; historyKey?: string }>
  | Readonly<{ type: "updateEntityStyle"; id: DiagramId; visualStyle?: DiagramVisualStyle; historyKey?: string }>
  | Readonly<{ type: "keyboard"; command: DiagramKeyboardCommand; options?: DiagramKeyboardOptions; historyKey?: string }>
  | Readonly<{ type: "setSelection"; selection: DiagramSelection; mode?: "replace" | "add" | "toggle"; historyKey?: string }>
  | Readonly<{ type: "editText"; id: DiagramId; text: string; historyKey?: string }>
  | Readonly<{ type: "setViewport"; viewport: Partial<DiagramViewport>; historyKey?: string }>
  | Readonly<{ type: "undo" }>
  | Readonly<{ type: "redo" }>

/** Metadata values are merged by key. Omitted keys are preserved; keys cannot be removed by this command. */
export type DiagramEntityUpdate = Readonly<{
  id: DiagramId
  metadata?: Readonly<Record<string, unknown>>
  orientationPolicy?: TextOrientationPolicy
}>

export type DiagramCommandResult = Readonly<{
  changed: boolean
  revision: number
  reason?: "scene-locked" | "invalid-command" | "merge-content-conflict" | "invalid-table-range"
  diagnostic?: string
}>

export type DiagramSweepTrimSide = "directed" | "both"
export type DiagramSweepTrimInput = Readonly<{ targetIds: ReadonlyArray<DiagramId>; stroke: ReadonlyArray<DiagramPoint>; tolerance: number; boundaryIds?: ReadonlyArray<DiagramId>; side?: DiagramSweepTrimSide; extent?: "crossing-to-boundary" | "beyond-boundary" | "crossing-side-to-endpoint" }>
export type DiagramSweepTrimFindingCode = "invalid-input" | "no-intersection" | "no-boundary" | "ambiguous-boundary" | "unsupported-boundary" | "ambiguous-intersection" | "self-intersecting-stroke" | "topology-ambiguous" | "unsupported-target" | "unsupported-geometry" | "connected-edge" | "locked-target" | "anchored-host"
export type DiagramSweepTrimFinding = Readonly<{
  code: DiagramSweepTrimFindingCode
  targetId?: DiagramId
  message: string
}>
/** World-space path replacement; pass directly to dispatchBatch() to commit one stroke atomically. */
export type DiagramSweepTrimUpdate = Readonly<{
  type: "updateShapePath"
  id: DiagramId
  pathContours: ReadonlyArray<DiagramPathContour>
  worldSpace: true
}>
export type DiagramSweepTrimTargetResult = Readonly<{
  id: DiagramId
  changed: boolean
  /** Exact retained contours in world coordinates, also used to construct preview. */
  retained: ReadonlyArray<DiagramPathContour>
  /** Exact removed contours in world coordinates, suitable for a live trim highlight. */
  removed?: ReadonlyArray<DiagramPathContour>
  /** Points where the freehand stroke crossed this target. Kept separately from resolved boundaries. */
  sweepCrossings: ReadonlyArray<DiagramPoint>
  /** Boundary crossings chosen along the target from each sweep crossing. */
  boundaryIntersections: ReadonlyArray<Readonly<{ point: DiagramPoint; boundaryId: DiagramId }>>
  /** @deprecated Use sweepCrossings. */
  cutPoints: ReadonlyArray<DiagramPoint>
  /** Renderer-ready canonical shape matching the result of `update`. */
  preview: DiagramShape | null
  update?: DiagramSweepTrimUpdate
  finding?: DiagramSweepTrimFinding
}>
export type DiagramSweepTrimResult = Readonly<{
  /** `ok` retains its input-validation meaning; status describes per-target outcome. */
  ok: boolean
  status: "applied" | "partial" | "unchanged" | "rejected"
  targets: ReadonlyArray<DiagramSweepTrimTargetResult>
  updates: ReadonlyArray<DiagramSweepTrimUpdate>
  findings: ReadonlyArray<DiagramSweepTrimFinding>
}>

export type DiagramBatchFailureReason = "revision-mismatch" | "invalid-command" | "unsupported-command" | "operation-id-conflict" | "scene-locked"
export type DiagramBatchResult = Readonly<{
  ok: boolean
  changed: boolean
  revision: number
  documentRevision: number
  failedCommandIndex: number | null
  reason: DiagramBatchFailureReason | null
  affectedIds: ReadonlyArray<DiagramId>
  diagnostic?: string
}>
/** `expectedRevision` retains its historical documentRevision semantics; `expectedDocumentRevision` is the explicit equivalent. If both are supplied, both must match the current documentRevision. */
export type DiagramBatchOptions = Readonly<{ expectedRevision?: number; expectedDocumentRevision?: number; operationId?: string }>
export type DiagramBatchPreviewResult = DiagramBatchResult & Readonly<{ scene?: SerializedDiagramScene }>
export type DiagramValidationIssue = Readonly<{ code: string; severity: "error" | "warning"; entityIds: ReadonlyArray<DiagramId>; message: string }>

export type DiagramInteractionTool = "pan" | "select" | "marquee" | "drag-selection" | "resize-selection" | "resize-table-axis" | "drag-edge-endpoint" | "drag-path-vertex" | "drag-edge-segment" | "connect-edge" | "draw-line" | "draw-path" | "draw-bezier" | "create-port" | "drag-port-anchor" | "edit-text"

export type DiagramBezierAnchor = Readonly<{ point: DiagramPoint; incoming: DiagramPoint; outgoing: DiagramPoint }>
export type DiagramBezierCreationOptions = Readonly<{ /** Screen-pixel radius for closing onto the first anchor. Defaults to snap tolerance (or 8px). */ closeTolerancePx?: number }>
export type DiagramPathCreationOptions = Readonly<{ /** Screen-pixel radius for closing onto the first vertex. Defaults to snap tolerance (or 8px). */ closeTolerancePx?: number }>
export type DiagramPathCreationPreview = Readonly<{ id: DiagramId; vertices: ReadonlyArray<DiagramPoint>; current: DiagramPoint; closing: boolean; closeTarget: DiagramPoint | null }>
export type DiagramBezierCreationPreview = Readonly<{
  id: DiagramId
  contour: DiagramPathContour
  anchors: ReadonlyArray<DiagramBezierAnchor>
  activeAnchor: DiagramBezierAnchor | null
  closed: boolean
  closing: boolean
  closeTarget: DiagramPoint | null
}>
export type DiagramBezierHandleKind = "anchor" | "incoming" | "outgoing"
export type DiagramBezierHandlePreview = Readonly<{ id: DiagramId; contourIndex: number; segmentIndex: number; handle: DiagramBezierHandleKind; anchorSide?: "start" | "end"; point: DiagramPoint; contours: ReadonlyArray<DiagramPathContour> }>

export type DiagramPortCreationOptions = Readonly<{
  /** Restrict placement to this host; useful when an inspector has already selected it. */
  hostId?: DiagramId
  /** Screen-pixel radius for preferring an existing line/path vertex. Defaults to interaction snap tolerance. */
  vertexTolerancePx?: number
  /** Opaque application-owned metadata copied into the created Port. */
  metadata?: DiagramMetadata
  /** Host-local outward direction; `auto` infers an unambiguous cardinal boundary side. */
  direction?: DiagramPortDirection
}>
export type DiagramPortCreationPreview = Readonly<{
  id: DiagramId
  hostId: DiagramId
  anchor: DiagramPortAnchor
  point: DiagramPoint
  metadata?: DiagramMetadata
  direction?: DiagramPortDirection
  snapResult?: DiagramSnapResult
}>
export type DiagramPortAnchorEditPreview = Readonly<{ id: DiagramId; hostId: DiagramId; anchor: DiagramPortAnchor; point: DiagramPoint; valid: boolean; snapResult?: DiagramSnapResult }>

export type DiagramResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w"

export type DiagramPointerEvent = Readonly<{
  id: number
  point: DiagramPoint
  shiftKey?: boolean
  /** Native Alt/Option modifier; resize gestures use it to anchor at the original center. */
  altKey?: boolean
  /** Native click detail; a value >= 2 completes click-to-place paths. */
  clickCount?: number
}>

export type DiagramTableResizeAxis = "row" | "column"
export type DiagramTableResizePreview = Readonly<{
  id: DiagramId
  axis: DiagramTableResizeAxis
  index: number
  size: number
  width: number
  height: number
  rowHeights: ReadonlyArray<number>
  columnWidths: ReadonlyArray<number>
  policy: "flexible" | "fixed"
}>

export type DiagramMarqueeMode = "intersect" | "contain"

export type DiagramInteractionSnapshot = Readonly<{
  tool: DiagramInteractionTool
  active: boolean
  activeGroupId: DiagramId | null
  editingLocked: boolean
  previewDelta: DiagramPoint | null
  resizePreview: DiagramResizeEntry | null
  resizePreviewEntries: ReadonlyArray<DiagramResizeEntry>
  tableResizePreview: DiagramTableResizePreview | null
  edgeEndpointPreview: DiagramEdgeEndpointPreview | null
  edgeSegmentPreview: DiagramEdgeSegmentPreview | null
  snapGuides: ReadonlyArray<DiagramSnapGuide>
  snapResult: DiagramSnapResult | null
  snapMarkers: ReadonlyArray<DiagramSnapCandidate>
  constraint: Readonly<{ kind: "axis" | "angle" | "ortho"; axis?: "x" | "y"; angle?: number }> | null
  dynamicInput: DiagramDynamicInputState | null
  edgeCreationPreview: DiagramEdgeCreationPreview | null
  shapeCreationPreview: DiagramShape | null
  pathCreationPreview: DiagramPathCreationPreview | null
  bezierCreationPreview: DiagramBezierCreationPreview | null
  bezierHandlePreview: DiagramBezierHandlePreview | null
  portCreationPreview: DiagramPortCreationPreview | null
  /** Optional for compatibility with third-party interaction snapshot adapters predating Port anchor editing. */
  portAnchorEditPreview?: DiagramPortAnchorEditPreview | null
  edgeWaypointPreview: Readonly<{ id: DiagramId; points: ReadonlyArray<DiagramPoint> }> | null
  pathVertexPreview: Readonly<{ id: DiagramId; index: number; point: DiagramPoint }> | null
  marquee: DiagramRect | null
}>

export type DiagramEdgeSegmentPreview = Readonly<{
  id: DiagramId
  segmentIndex: number
  axis: "horizontal" | "vertical"
  path: ReadonlyArray<DiagramPoint>
  points: ReadonlyArray<DiagramPoint>
  source: DiagramEdgeEndpoint
  target: DiagramEdgeEndpoint
  diagnostics?: DiagramOrthogonalRouteResult["diagnostics"]
}>

export type DiagramEdgeSegmentCommitResult = Readonly<
  | { status: "committed" }
  | { status: "no-route"; diagnostics: DiagramOrthogonalRouteResult["diagnostics"] }
>

export type DiagramDynamicInputState = Readonly<{ x: number; y: number; dx: number; dy: number; length: number; angle: number }>
export type DiagramEdgeCreationPreview = Readonly<{
  id: DiagramId
  source: DiagramEdgeEndpoint
  target: DiagramEdgeEndpoint
  points: ReadonlyArray<DiagramPoint>
  path: ReadonlyArray<DiagramPoint>
  diagnostics?: DiagramOrthogonalRouteResult["diagnostics"]
  prospectiveJunctions?: ReadonlyArray<DiagramJunctionRenderGeometry>
  /** Present when the document changed and revalidation produced a different plan; confirm again after inspecting the updated preview. */
  commitBlocked?: "document-changed"
}>
export type DiagramCardinalDirection = "north" | "east" | "south" | "west"
export type DiagramEdgeRouting = Readonly<{
  mode: "auto" | "manual"
  /** `simple` is the interactive direct/L/Z/U strategy. Omission preserves legacy obstacle-aware auto routing. */
  strategy?: "simple" | "obstacle-aware"
  /** Preserve grid-aligned generated route vertices when the host scene changes. */
  strictGrid?: boolean
  gridSize?: number
  clearance?: number
  terminalLead?: number
  firstAxis?: "horizontal" | "vertical"
  sourceDirection?: DiagramCardinalDirection
  targetDirection?: DiagramCardinalDirection
  /** Ordered fixed world-space constraints; generated route bends are not fed back as constraints. */
  waypoints?: ReadonlyArray<DiagramPoint>
  /** One soft gesture route preference used to keep an automatic draft on its chosen side while that route remains feasible. */
  routeHint?: DiagramPoint
  maxBends?: number
  maxRouteBends?: number
  tieBreak?: "coordinates" | "horizontal-first" | "vertical-first"
}>
export type DiagramRouteObstacle = Readonly<{ id?: DiagramId; bounds: DiagramRect }>
export type DiagramRouteCrossingCandidate = Readonly<{ id: DiagramId; points: ReadonlyArray<DiagramPoint> }>
export type DiagramOrthogonalRouteOptions = Readonly<{
  /** `simple` skips obstacle search; omission preserves the existing obstacle-aware public behavior. */
  strategy?: "simple" | "obstacle-aware"
  mode?: "manual" | "auto"
  /** Restrict endpoints, leads, waypoints, obstacle bounds, and generated bends to this grid. */
  strictGrid?: boolean
  gridSize?: number
  terminalLead?: number
  /** Legacy preference retained for callers that only want a single elbow. */
  firstAxis?: "horizontal" | "vertical"
  sourceDirection?: DiagramCardinalDirection
  /** Direction of the final segment as it approaches the target. */
  targetDirection?: DiagramCardinalDirection
  /** Ordered fixed intermediate points. Leads apply only at source and target. */
  waypoints?: ReadonlyArray<DiagramPoint>
  /** One preferred intermediate point. Routing retries without it if the preference becomes infeasible. */
  routeHint?: DiagramPoint
  /** Hard upper bound on generated bends; explicit waypoint corners are excluded. */
  maxBends?: number
  /** Hard upper bound on all route corners, including turns at explicit waypoints. */
  maxRouteBends?: number
  obstacles?: ReadonlyArray<DiagramRouteObstacle>
  /** Existing manual connector paths are a soft preference: crossings are minimized after route length. */
  existingRoutes?: ReadonlyArray<DiagramRouteCrossingCandidate>
  clearance?: number
  /** Stable final tie-break; defaults to lexicographic world coordinates. */
  tieBreak?: "coordinates" | "horizontal-first" | "vertical-first"
}>
export type DiagramOrthogonalRouteResult = Readonly<{
  points: ReadonlyArray<DiagramPoint>
  path: ReadonlyArray<DiagramPoint>
  firstAxis: "horizontal" | "vertical"
  diagnostics: ReadonlyArray<Readonly<{ code: "terminal-leads-overlap" | "no-route" | "escape-direction-conflict" | "waypoint-blocked" | "bend-limit"; message: string }>>
}>

export type DiagramEdgeEndpointPreview = Readonly<{
  id: DiagramId
  endpoint: "source" | "target"
  point: DiagramPoint
  connection?: DiagramEdgeEndpoint
  prospectiveJunction?: DiagramJunctionRenderGeometry
}>

export type DiagramSnapContext = Readonly<{
  gridSize?: number
  /** When true with a positive gridSize, the grid wins over incompatible geometric candidates. */
  strictGrid?: boolean
  radius?: number
  /** Screen-space snap radius; takes precedence over legacy world-unit radius. */
  tolerancePx?: number
  kinds?: ReadonlyArray<DiagramSnapKind>
  origin?: DiagramPoint
  angleIncrement?: number
  additionalAngles?: ReadonlyArray<number>
  ortho?: boolean
  /** Internal/adaptor opt-in for candidate diagnostics while preserving legacy result shapes. */
  includeCandidates?: boolean
  /** Restrict point or translation snapping to this movement axis. */
  axisConstraint?: "x" | "y"
  snapToPorts?: boolean
  snapToAlignment?: boolean
  snapToGuides?: boolean
  snapToEqualSpacing?: boolean
  excludeIds?: ReadonlySet<DiagramId>
  angleConstraint?: number
  custom?: (point: DiagramPoint) => DiagramPoint | null
}>

export type DiagramSnapResult = Readonly<{
  point: DiagramPoint
  snapped: boolean
  source: DiagramSnapKind | "angle" | "custom" | null
  targetId?: DiagramId
  candidate?: DiagramSnapCandidate
  candidates?: ReadonlyArray<DiagramSnapCandidate>
}>

export type DiagramSnapKind = "grid" | "port" | "connector" | "endpoint" | "midpoint" | "center" | "intersection" | "perpendicular" | "nearest" | "alignment" | "equal-spacing" | "guide"

export type DiagramSnapCandidate = Readonly<{
  kind: DiagramSnapKind
  point: DiagramPoint
  targetId?: DiagramId
  distancePx: number
}>
export type DiagramConnectorAttachment = Readonly<{ edgeId: DiagramId; point: DiagramPoint; fraction: number; distance: number }>

export type DiagramSnapOptions = Readonly<{
  tolerancePx?: number
  gridSize?: number
  kinds?: ReadonlyArray<DiagramSnapKind>
  snapToGuides?: boolean
  excludeIds?: ReadonlySet<DiagramId>
  origin?: DiagramPoint
  angleIncrement?: number
  additionalAngles?: ReadonlyArray<number>
  ortho?: boolean
}>

export type DiagramTranslationSnapResult = DiagramSnapResult & Readonly<{
  guides: ReadonlyArray<DiagramSnapGuide>
}>

export type DiagramSnapGuide = Readonly<{
  kind: "alignment" | "equal-spacing" | "user-guide"
  axis: "x" | "y"
  start: DiagramPoint
  end: DiagramPoint
}>

export type DiagramInteractionSnapOptions = Readonly<{
  enabled?: boolean
  /** Pointer tolerance in screen pixels. Converted to world units using the current zoom. */
  tolerancePx?: number
  /** Connector endpoint capture radius for ports, in screen pixels. Defaults to tolerancePx. */
  portTolerancePx?: number
  /** Connector route snap tolerance; falls back to tolerancePx. */
  connectorTolerancePx?: number
  /** Grid spacing in world units. Omit to disable grid snapping. */
  gridSize?: number
  /** Grid wins over incompatible geometry snaps; requires an enabled snap and positive gridSize. */
  strictGrid?: boolean
  snapToPorts?: boolean
  snapToConnectors?: boolean
  snapToAlignment?: boolean
  snapToGuides?: boolean
  snapToEqualSpacing?: boolean
  kinds?: ReadonlyArray<DiagramSnapKind>
  angleIncrement?: number
  additionalAngles?: ReadonlyArray<number>
  /** Constrain drawing endpoints to 90-degree increments; does not constrain moves or handle edits. */
  ortho?: boolean
  /** Endpoint drags reattach only when explicitly enabled; default keeps legacy free-point behavior. */
  endpointMode?: "free" | "reattach"
}>

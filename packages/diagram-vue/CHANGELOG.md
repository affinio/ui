# @affino/diagram-vue

## 0.42.0

### Minor Changes

- Exposed Core active-group navigation through `useDiagramPointerController()` and made `state.value.activeGroupId` reactive.
- Updated the workspace dependency to `@affino/diagram-core` 0.44.0.

## 0.41.0

### Minor Changes

- Exposed Core's `portSelectionBehavior` through `useDiagramPointerController()` and updated the workspace dependency to `@affino/diagram-core` 0.43.0.

## 0.40.0

### Minor Changes

- Updated the workspace dependency to `@affino/diagram-core` 0.42.0.
- Do not capture the pointer when starting persistent click-created connectors, so releasing the first click leaves the route preview active until the next click.

## 0.39.0

### Minor Changes

- Updated the workspace dependency to `@affino/diagram-core` 0.41.0 so adapter consumers resolve the compatible Core release.

## 0.38.0

### Minor Changes

- Added `guideAxis` so ruler orientation and created guide orientation can differ while preserving the legacy default.
- Added perpendicular world-coordinate measurement, Escape and invalid-release cancellation, and the `cancel-guide` event.
- Routed Delete and Backspace through the pointer controller's standard Core delete command outside text-entry targets.

## 0.37.0

### Minor Changes

- Added live coordinate labels to `DiagramGuidePreview` and selected-guide feedback in `DiagramGuidesOverlay`.
- Hardened ruler and guide dragging with pointer identity, capture release, and cancellation handling.

## 0.36.0

### Minor Changes

- Added `labelEveryTick` and `minimumTickStep` props to `DiagramRuler`, forwarded to Core tick resolution.

## 0.35.0

### Minor Changes

- Accepted read-only presentation sources in entity and connector projections and added pointer-transparent `DiagramTableView` rendering for immutable scenes.
- Added source and render-scope identities for safely composing documents with colliding entity IDs or independent content contexts.
- Added `beginPortAnchorEdit()` and `getSvgPortAnchorEditPreviewProps()` to expose valid/invalid Port reposition previews and commit through Core's one-operation history.

## 0.34.0

### Minor Changes

- Exported reusable `DiagramRuler`, `DiagramGuidesOverlay`, and `DiagramGuidePreview` components for adaptive rulers, ruler-to-guide creation, transient guide preview, and persistent guide editing.
- Added `DiagramSelectionExtent` and `DiagramCursorIndicator` overlays for selection bounds and world-coordinate cursor indicators.
- Preserved the existing `live`, `ghost`, and `outline` interaction preview modes.

## 0.33.0

### Minor Changes

- Added reactive `contentOverrides` to visible Text projections and `DiagramTableView`; Text renderers receive `displayText`, while overridden Text and Cell values cannot be edited as authoritative content.
- Extended the Diagram Table Workbench with a Design / Preview presentation example.

## 0.32.0

### Minor Changes

- Generalized live, ghost, and outline presentation from object translation to all Core-resolved edit candidates. Ghost and outline retain committed object geometry while exposing transient candidates, including actual attached connector routes; the old drag-named options and projection fields remain deprecated aliases through the current major.
- Added optional pointer-preview projection to `useDiagramVisibleEntities()` so dragged entities, attached ports, selection handles, and overlay anchors stay aligned during interaction.
- Applied Core-resolved parent transforms in SVG, DOM, and table rendering.
- Added Core-driven merged Table rendering, cell-range selection, border presets, track resizing, editing overlays, and optional browser Canvas text measurement.
- Hid segment drag handles for terminal runs attached to ports while retaining editable interior segment handles.
- Updated SVG, DOM, and table rendering to consume Core-resolved transform origins.
- Documented the Core-owned simple interactive connector preview and explicit advanced routing boundary; no routing mathematics was added to Vue.

## 0.31.0

### Minor Changes

- Exported the shared SVG transform helper for consumers rendering Core-resolved geometry.

## 0.30.0

### Minor Changes

- Exposed refreshed connector route previews and the typed `commitBlocked: "document-changed"` state through the pointer controller, allowing consumers to require confirmation when a document edit changes the active plan.

## 0.29.0

### Minor Changes

- Added a unified cross-kind `ordered` projection and forwarded Core-resolved entity styles to SVG props.
- Forwarded native `altKey` through the pointer controller for center-based resize gestures; Shift + Alt/Option preserves aspect ratio around the original center.

## Unreleased

## 0.28.0

### Minor Changes

- Forwarded `snap.ortho` path previews use the same axis-constrained vertices as Core commits.
- Exposed Core's route-wide bend limit and Trim ray extent through existing typed options.
- Forwarded Bézier creation previews now expose the corrected Core tangent direction, matching the saved contour.
- Expanded `beginPathCreation()` options so the Vue pointer controller forwards Core path creation options.

## 0.27.0

### Minor Changes

- Exposed Core connector attachment previews, including prospective junction markers, through the reactive pointer snapshot and connector rendering projection.
- Added SVG junction marker props; applications can render filled junction dots or omit the marker without changing connector topology.

## 0.26.0

### Minor Changes

- Exposed Core's opt-in strict-grid behavior through the existing typed `useDiagramPointerController({ snap })` option without adding adapter-side geometry calculations.

## Unreleased

### Fixed

- Documented strict-grid's expanded Core guarantee for group, path, hosted-port, and automatic-route geometry; the adapter continues to forward the typed `snap` policy without app-specific geometry.
- Forwarded Enter to Core path creation so click-to-place paths finish through the public SVG pointer props.
- Documented Core `snap.ortho` for drawing and orthogonal endpoint edits; selection dragging remains unconstrained unless Shift is held.

## 0.25.0

### Minor Changes

- Updated the typed pointer adapter contract for Core 0.27 orthogonal route options and diagnostics. Existing preview state now exposes obstacle-aware routes without duplicating route calculation in Vue.

## 0.24.0

### Minor Changes

- Added reactive `useDiagramConnectorRendering()` and SVG path helpers for Core-computed connector corner rounding and crossing bridges. Rendering options are not persisted in the scene.

## 0.23.0

### Minor Changes

- Exposed `beginBezierCreation()`, `finishBezierCreation()`, and `beginBezierHandle()` through the typed pointer controller, including reactive draft and handle previews.
- Added `DiagramBezierOverlay` for SVG-native cubic previews, anchors, tangent guides, and zoom-stable editing handles; Enter finishes and Escape cancels an active draft.
- Projected all four side resize handles for selected entities and group selections, added typed `beginResizeHandle()`/`beginResizeSelectionHandle()` methods, and routed Escape cancellation through Core.
- Exposed oriented selection-frame corners for selected free straight edges through `overlayAnchors`.

## 0.22.0

### Minor Changes

- Added midpoint handles for orthogonal connector segments and exposed `beginEdgeSegmentHandle()` plus reactive `edgeSegmentPreview` through the pointer controller.
- Updated the Core workspace dependency for segment editing and related connector interaction fixes.
- Exposes Core's `snap.portTolerancePx` through `useDiagramPointerController()` for independent zoom-stable connector port capture.

## 0.21.1

### Patch Changes

- Preserve camera position and zoom when ResizeObserver updates the viewport extent; page constraints no longer cause incremental camera drift during layout changes.

## 0.21.0

### Minor Changes

- Exposed Core's runtime scene editing lock in the reactive pointer snapshot and refreshes/cancels active previews when the lock changes.
- Native SVG projections preserve Core cubic Bézier path commands and compound contour fill behavior.


## 0.20.0

### Minor Changes

- Added `beginPortCreation()` and reactive port placement preview through `useDiagramPointerController()`.
- Exported `getSvgPortCreationPreviewProps()` to render the transient marker from the Core snapshot without DOM geometry workarounds.
- Updated the workspace dependency to `@affino/diagram-core` 0.21.0.

## 0.19.0

### Minor Changes

- Exposed anchored port host and anchor descriptors through the SVG renderer projection while rendering and hit targets continue to use Core geometry snapshots.
- Updated the workspace dependency to `@affino/diagram-core` 0.20.0.

## 0.18.0

### Minor Changes

- Forwarded live Shift constraints through click-to-place line and path interactions.
- Rendered table title vertical alignment and added an accessible alignment control.
- Updated the workspace dependency to `@affino/diagram-core` 0.19.0.

## 0.17.0

### Minor Changes

- Added SVG path-data projection for exact circular contours.
- Added Arc, Trim, Trim & Join, and Subtract controls with preview and apply flows to the diagram playground.
- Updated the workspace dependency to `@affino/diagram-core` 0.18.0.

## 0.16.0

### Minor Changes

- Exposed click-to-place line, path, and connector methods and reactive Core preview snapshots through `useDiagramPointerController()`.
- Projected selected path vertices and connector waypoints as typed editing handles.
- Updated the workspace dependency to `@affino/diagram-core` 0.17.0.

## 0.15.0

### Minor Changes

- Render Core rectangle corner radii through SVG `rx`/`ry` projection.
- Render and edit optional table titles through `DiagramTableView` and `useDiagramTable`, without treating titles as data rows or cells.
- Updated the `@affino/diagram-core` workspace dependency to 0.16.0.

## 0.14.0

### Minor Changes

- Exposed typed snap markers, constraint state, numeric input, line and connector creation, and preview geometry through `useDiagramPointerController()`.
- Added zero-based `v-model:active-cell`, accessible selected-cell state, arrow-key event isolation, and screen-sized row/column resize handles with cancelable previews.
- Updated the `@affino/diagram-core` workspace dependency to 0.15.0.

## 0.13.0

### Minor Changes

- Added optional viewport constraints to `useDiagramPointerController()` and `useDiagramViewport()`. Pan gestures and programmatic viewport updates are clamped consistently when configured.
- Updated the `@affino/diagram-core` workspace dependency to 0.14.0.

## 0.12.0

### Minor Changes

- Group rotation updates Vue selection bounds and toolbar capability checks through the existing reactive scene controller; table views render their Core rotation.
- Updated the `@affino/diagram-core` workspace dependency to 0.13.0.

## 0.11.1

### Patch Changes

- Starting cell editing with a printable key now replaces the current text while preserving IME and shortcut behavior. Added a theme-token-backed `:focus-visible` cell ring without changing grid strokes.

## 0.11.0

### Minor Changes

- Included Core flip transforms in SVG/DOM render props and reflected `DiagramTableView` content with its table geometry.
- Updated the `@affino/diagram-core` workspace dependency to 0.12.0.

## 0.10.0

### Minor Changes

- `DiagramTableView` accepts an optional `DiagramPointerController` and renders live table movement and resize previews, including multi-selection and Core group resize. Previews do not change the committed scene until pointer-up.
- Added `showToolbar?: boolean` to `DiagramTableView` (default `true`) so applications can place table commands in an external inspector while retaining cell editing.
- Updated the `@affino/diagram-core` workspace dependency for table resize preview projection.

## 0.9.0

### Minor Changes

- Added `DiagramTableView` and `useDiagramTable` for SVG-native table rendering, accessible cell editing/navigation, and undoable row, column, alignment, and border controls backed by `@affino/diagram-core`.

## 0.8.0

### Minor Changes

- Updated the core dependency to `@affino/diagram-core` 0.10.0. Existing pointer events continue forwarding `shiftKey` for endpoint and resize constraints.

## 0.7.0

### Minor Changes

- Updated the core dependency to `@affino/diagram-core` 0.9.0 for Shift-constrained selection dragging; the existing pointer adapter forwards the modifier state.

## 0.6.0

### Minor Changes

- Exposed drag snap guides through the public pointer interaction snapshot and added snapping options to `useDiagramPointerController()`.

## 0.5.0

### Minor Changes

- Projected source and target endpoint handles for selected edges to `activeHandles`.
- Updated the core dependency to `@affino/diagram-core` 0.6.0 for endpoint drag previews and commits.

## 0.4.0

### Minor Changes

- Updated the adapter's core dependency to `@affino/diagram-core` 0.5.0, exposing undoable multi-entity metadata updates through the existing engine command API.

## 0.3.0

### Minor Changes

- Batched pointer-driven snapshot publication to one animation-frame update.
- Corrected rotated rendering geometry and external text-editor viewport synchronization.
- Preserved stable Vue projections for unchanged geometry while keeping interaction cleanup deterministic.


# Diagram Core Region Geometry

## Geometry audit

Before DG1, `@affino/diagram-core` exposed `DiagramPoint`, `DiagramRect`, `DiagramPathSegment`, `DiagramPathContour`, `DiagramGeometry`, rectangle helpers, path utilities, and resolved `DiagramEngine` geometry snapshots from the package root.

- Shapes include rectangles, ellipses, lines, and custom string kinds. A shape may carry points or path contours. Paths support line, circular arc, and cubic segments; contours carry `closed` and `hole` markers, and resolved style includes nonzero/evenodd fill rules.
- Path operations include curve flattening, path transforms, exact line/arc/cubic bounds points, trim operations, and line-segment intersection. These are path-specific helpers, not general region booleans.
- Geometry snapshots expose stable IDs, kind, world bounds, optional corners, route points, transformed contours, and styles. DiagramEngine caches resolved geometry and world transforms; nested retained groups apply translation, rotation, and reflection. Group scale is not part of the current model.
- Connector routes are exposed as resolved paths. Geometry hit bounds include interaction padding; they are not stroke footprints. There was no public polygon-region type or general union, difference, intersection, point-in-region, or region relationship contract.
- The package root uses wildcard exports for geometry, path operations, render styles, and public types. DG1 follows this pattern and adds region exports without requiring an engine for generic region operations.

## Public value contract

`DiagramRegion` uses `{ components: [] }` for empty; each component owns an outer contour and its holes. Contours are open arrays of `DiagramPoint` in document units: do not repeat the first vertex at the end. The implicit closing edge connects the last vertex to the first. Constructors normalize outer winding to positive shoelace area and hole winding to negative area. In the numeric x-right/y-up plane these are counter-clockwise outers and clockwise holes; diagram coordinates commonly increase downward on screen, so their visual screen winding appears reversed. Constructors collapse adjacent near-duplicate points, copy input, and freeze output. Holes must be strictly inside their component outer ring and may not touch, overlap, or contain one another. Components may touch at vertices but may not overlap in their interiors. Self-intersections, degenerate contours, non-finite coordinates, invalid hole ownership, and invalid derived area throw; no topology repair is attempted.

The default absolute tolerance is `1e-9` document units. It applies to adjacent duplicate removal, point/segment boundary classification, and near-coincident orthogonal coordinate compression. This is a deterministic IEEE-754 policy, not exact arithmetic. `normalizeRegion` revalidates, copies, normalizes winding, and freezes a serializable region. `regionBounds` returns `null` for empty regions; `regionArea` throws if the derived area is non-finite.

## Boolean scope and complexity

`unionRegions`, `subtractRegions`, and `intersectRegions` currently accept orthogonal polygon contours only. They use a coordinate-compressed arrangement: collect unique x/y coordinates, classify each cell by its midpoint, apply the boolean predicate, cancel shared cell edges, and stitch the remaining boundaries. Concavity, holes, shared edges/vertices, overlapping exclusions, disconnected components, and empty output are preserved. No bounding-box substitution is used.

For X unique x coordinates, Y unique y coordinates, and N total input edges, worst-case work is O(X·Y·N + N²), including input topology validation, with O(X·Y + N) arrangement memory. The default arrangement cap is 250,000 cells and can be adjusted with a positive safe integer `maxBooleanCells`. Angled edges are rejected. General polygon clipping is a later milestone; no clipping dependency or other runtime dependency was added.

## Relationships and queries

`classifyRegionPoint` distinguishes `inside`, `outside`, and `boundary`. `classifyRegionSegment` returns `inside`, `outside`, `crossing`, or `touching`, plus whether interior/exterior points occur and the boundary intersection points. `relateRegions(a, b)` defines `contained` as A within B (boundary allowed), `contains` as B within A, and reports `equal`, boundary intersection, interior intersection, and strict containment separately. Boundary-only contact, including shared edges/vertices, is `touching`; complete equality is `equal`. Empty equals empty and is considered contained only by empty under this non-vacuous convention.

Resolved entity queries use cached engine world-space geometry and do not dispatch commands. `centerline` evaluates exposed straight segments from edge, line, and path geometry. `fill` evaluates unrounded rectangle shapes and closed line-only shape contours; explicit `fill: "none"` has no filled area. `stroke` and `visible` return unsupported diagnostics. `bounds` returns a conservative disjoint result only when the entity AABB and region AABB are disjoint; overlapping AABBs are indeterminate. Group queries aggregate descendants and never fill gaps between them. Batch queries preserve scene order and entity IDs and reuse the engine's geometry cache.

Arcs and cubic segments are unsupported in region queries. `createRegionFromContours` rejects them. The existing `flattenPathContour` approximation uses angular step `Math.PI / 48` by default for arcs and a `0.01` document-unit flatness criterion for cubics, capped at recursion depth 20. It is not part of exact region evaluation and does not provide a strict global intersection error bound. Stroke width, caps, joins, dash patterns, text glyph footprints, table cell footprints, ellipses, rounded rectangles, and arbitrary filled-node footprints are not evaluated by DG1.

## Non-mutation

Region constructors do not mutate caller geometry. Boolean and query operations return new values or results. Diagram entity queries only read resolved snapshots and scene data; tests compare serialized scene content and working revision before and after queries. Selection/history are not accessed by the query implementation.

## Measurement

The `bench:regions` script records construction, booleans, point/segment classification, and fill queries for 100, 1,000, and 10,000 entities. It reports runtime, fixture sizes, warmup/sample counts, p50/p95/p99, and post-run heap use. Current local measurements are summarized in the package README and are observations, not guarantees.

## Deferred

- General angled polygon boolean clipping.
- Curve-aware entity and region intersection with bounded uncertainty.
- Stroke-footprint and combined-visible geometry modes.
- Accurate text/table/ellipse and rounded-rectangle occupied geometry.
- Positive-clearance offset/buffer operations.
- Engineering layout or routing policy.

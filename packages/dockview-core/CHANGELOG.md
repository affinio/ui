# Changelog

## 0.2.1

- Continue cascade resizing through siblings on both sides of the dragged boundary.

## 0.2.0

- Add opt-in cascade resizing through sibling regions while respecting min/max bounds and preserving fixed/flex sizing modes.
- Expose cascade mode through resize candidate preview and resize commit APIs.

## 0.1.0

- Initial release of the headless versioned workspace tree, panel registry, command engine, normalization, split constraints/resolution, and JSON serialization API.
- Add non-mutating constraint-resolved docking candidates; directional and center docking; tab reorder; and restriction-aware atomic commands.
- Add persistent collapse preferences and transient non-destructive tab-group maximize/restore presentation.

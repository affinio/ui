# Changelog

## 0.2.1

- Enable bidirectional sibling cascade for Dockview and AffinoSplitView pointer and keyboard resizing.

## 0.2.0

- Use cascade resize candidates for pointer and keyboard resizing in Dockview and AffinoSplitView.
- Keep resize preview and commit allocations consistent across all sibling regions.

## 0.1.0

- Initial release of Vue split and dock workspace components with Core-backed constraint resolution and interactive pointer/keyboard resizing.
- Add pointer tab reorder and directional docking previews, dynamic panel metadata, eager/lazy/active-only rendering policies, guarded close requests, and accessible overflow activation.
- Add accessible collapse/expand and maximize/restore controls with consumer-owned `headerActions` customization and scoped workspace boundaries.

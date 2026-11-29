# Dockview 0.1.0 release candidate

## Manifest and publication order

| Package | Candidate | Runtime dependencies | Publish order |
|---|---:|---|---:|
| `@affino/dockview-core` | `0.1.0` | None | 1 |
| `@affino/dockview-vue` | `0.1.0` | `@affino/dockview-core: ^0.1.0`; Vue `^3.3.0` peer | 2 |

Both packages are public ESM packages with MIT license metadata and public root exports. The Vue stylesheet is exported as `@affino/dockview-vue/style.css`. The workspace dependency `workspace:^` is rewritten by pnpm packing to the public `^0.1.0` range, verified from the actual Vue tarball. Publish Core first and verify registry visibility before publishing Vue so Vue's dependency can resolve. These versions follow the repository's existing initial-package convention; no version bump is required for this first release. Both manifests remain at `0.1.0` in this candidate.

## Candidate verification

Release checks are run independently because Core must be available before Vue in the publication sequence:

```sh
pnpm install --frozen-lockfile
pnpm run release:check:package -- @affino/dockview-core
pnpm run release:check:package -- @affino/dockview-vue --browser-script test:dockview:browser
pnpm --filter demo-vue type-check
pnpm --filter demo-vue build
node scripts/accept-dockview-presentation.mjs
```

The candidate was additionally packed to local tarballs and installed into a clean isolated Vue 3 consumer without workspace aliases. ESM import, declarations including the scoped header slot, CSS, Vite startup/build, recursive layout, resize, docking, lifecycle policies, guarded close, overflow, presentation, persistence, and workspace isolation were checked against those tarballs. The complete workspace browser suite passed all 65 scenarios. The reviewed collapse/maximize/restore screenshots capture the workspace itself; the Dockview route suppresses the unrelated global overlay-stack HUD to prevent it from covering the example. The performance methodology/results are recorded in `dockview-infrastructure-audit.md` and the package READMEs. These checks do not publish.

## Publication authorization and registry verification

No automated publish workflow exists in this repository, and this candidate has not been published. Publication remains a separate maintainer-authorized action. Once separately authorized:

1. Publish `@affino/dockview-core@0.1.0` using the approved maintainer process.
2. Verify the exact registry artifact with `pnpm run release:verify:published -- @affino/dockview-core@0.1.0`.
3. Publish `@affino/dockview-vue@0.1.0` only after Core registry verification passes.
4. Verify Vue with `pnpm run release:verify:published -- @affino/dockview-vue@0.1.0`.
5. Create a clean Vue 3 consumer from the registry packages, confirm installed package versions, run TypeScript and Vite development/production checks, and execute representative Chromium workflows: recursive split sizing, directional docking, close guard, overflow activation, collapse/expand, maximize/restore, serialization, and stateful panel relocation.

The repository verification script checks exact registry visibility, installs without workspace resolution, performs native Node ESM imports, and checks exported stylesheets. If registry-installed contents, declarations, dependency ranges, or behavior differ materially from the accepted tarballs, stop release rollout and investigate the publication pipeline. Do not recommend consumer-side patches or workarounds for a defective published artifact.

## Current assessment

The public surface, documentation, serialization compatibility, visual artifacts, package gates, Chromium suite, and packed consumer checks are complete for the initial public release. The original DV4 Chromium renderer crash cause remains unknown; it did not recur in the subsequent isolated repetition or complete 65-scenario run. It is not treated as a current release blocker. Publication itself is intentionally not performed as part of candidate preparation.

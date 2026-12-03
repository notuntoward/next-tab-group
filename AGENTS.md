# AGENTS.md — next-tab-group

## Task scope and validation

Cache exact instructions per checkout/task; read guides only for changed areas.
Restore only missing/changed sections after compaction.
- Docs/instructions-only: text/link/format checks, not application tests/builds,
  browsers, installs or consumer sweeps. This qualifies completion gates below.
- Publication-only: reuse green checks/artifacts for unchanged code, dependencies,
  build inputs AND linked commons; validate unchecked pending source once.
- Source changes: targeted iteration tests, required final checks once; reuse
  composite steps and verify their bundle rather than rebundling.
Keep fresh Git branch/identity/message/hook checks and final remote-tip verification.

## Shared library: commons

Use commons for workspace/window/tab/focus, per-window timers/clipboard, modal,
search, geometry, page-color and line-flash helpers; never duplicate its
undocumented Obsidian adapters in plugin code. For an owned-area change, consult
the installed module exports and relevant commons guide sections. Change commons
with a regression test if needed, never a local copy. Docs/publication-only work
does not require opening the library or rebuilding its consumers.
Local adoption uses file:../obsidian-commons; obey the library's existing
commons-adoption branch and explicit-ref/tag-disabled publication rules.

<!-- BEGIN SUITE IMPACT -->

## Suite impact

### Evidence-first testing and debugging

A passing fixture does not prove the user's app is fixed. Verify the loaded
artifact and actual output separately from the on-disk build. On the first
real/test disagreement, stop speculative fixes: choose one bounded read-only
probe of the failing operation, compare relevant environment/timing/geometry,
then make the observed condition a focused regression. Verify its expected
pre-fix failure and assert the required persisted/visual/integration result,
not just a marker, status message or the existence of output. Preparation
errors and skipped visual checks are not successful capture or acceptance.

Iterate with targeted checks and fast bundling; run required final gates once
for the last affected inputs. When tests cannot prove the real outcome, request
one bounded user re-check and inspect its new result read-only before declaring
success. Correlate/redact bounded diagnostics and export them before reload
clears an in-memory buffer; remove them or obtain permission to retain them.

Use an existing isolated app harness with temporary user data and synthetic
fixtures when needed. Verify its runtime/artifact, record test-only flags and
skips, and clean up only owned processes/temp paths. Never automate regressions
in a real vault/profile or import private sessions. This does not require new
harnesses, installs or app tests for documentation-only work. The worked
Obsidian procedure is in the commons guide noted below; global personal rules
apply the same evidence-first workflow to non-Obsidian projects.

See `docs/testing.md` in the obsidian-commons checkout
when investigating a real/test mismatch; do not preload unrelated guides.

Before and after source or contract changes, run
`node ../obsidian-commons/scripts/inventory.mjs impact`. Read only the listed required contract peers and
same-surface symmetry candidates; do not scan every sibling repository. Run
their configured checks only when the report or changed contract requires them.

Run `node ../obsidian-commons/scripts/inventory.mjs release-check` before source release. The report
distinguishes a valid bundled runtime artifact from reproducible source
dependencies. If the project declares a shared-package link, pin an immutable
tag/commit before release and pass the check again.

Run `node ../obsidian-commons/scripts/inventory.mjs community-review <project|all>` for the Obsidian
community-rule lint gate. This command runs only each selected repository's
local `npm run lint:community-review`; a consumer check/build must never start a
suite traversal. Standalone browser userscripts are outside the Obsidian
runtime profile and remain under the repository's normal lint rules.

For manual repository maintenance, run `node ../obsidian-commons/scripts/inventory.mjs bot-prs
<project...>` and `node ../obsidian-commons/scripts/inventory.mjs maintain <project...>`. They default to
dry-run; add `--apply` only to approve/update eligible bot PRs and synchronized
rule dependencies. `maintain` implicitly adds commons for any Obsidian review
target; positional `all` selects the entire inventory.
<!-- END SUITE IMPACT -->
Before and after source or contract changes, run
`node ../obsidian-commons/scripts/inventory.mjs impact`. Read only the listed
required contract peers and same-surface symmetry candidates; do not scan every
sibling repository. Run their configured checks only when the report or changed
contract requires them.

`file:../obsidian-commons` is valid local build input because esbuild bundles
imported commons source into `main.js`. Before source release, pin an immutable
commons tag/commit and pass
`node ../obsidian-commons/scripts/inventory.mjs release-check`.

## Workspace and picker safety

Before changing lifecycle or picker keyboard/focus behavior, read the relevant
sections of [the regression guide](docs/AGENT-REGRESSIONS.md) and the cited
architecture/collection tests. Detailed behavior rules remain intact; history
lookup is conditional and bounded rather than ten full patches per change.
Only detach leaves; never mutate container/layout persistence. Close only
already-open, modal-free windows with no leaves. Keep captured destination
snapshots, include destination tabs in multi-collection, use the canonical commons
model/recency, one shortcut registration and one owned UI state. Checked, cursor
and hover states are distinct; only checked rows are collected. Preserve native
modal opening, real-browser focus preconditions and searchable recognizable titles.
The production build includes lint, full units, types and bundle; do not repeat them.

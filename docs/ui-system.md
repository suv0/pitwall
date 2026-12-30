# Pitwall UI system: audit and migration

## Goal
One design language and one rendering primitive per shared behavior, with purpose-first work status, consistent accessible controls, and no change to scheduling or merge gates. Desktop, phone, browser and Tauri share the same panel; the tray uses native controls intentionally.

## Evidence and existing architecture (2026-12-29)
- 320 tracked files; 236 HTML/CSS/JS/MJS/UI-source matches, mostly automation/server logic. The actual panel is server/index.html: measured 5,163 lines / 582,666 bytes before the latest component pass.
- Inventory in that page: 172 button markup occurrences, 26 SVG occurrences (not all icons: some charts), 124 inline style attributes, 5 tablists, 248 named functions, 109 custom-property declarations across themes and scopes, 45 unique CSS custom properties before the latest token pass.
- Native Tauri app is a wrapper for the same web panel, not a second independent UI.
- Theme colors, badges, cards and base button CSS already exist; current debt is repeated markup, component-local rules, scattered spacing, mixed status descriptions and inconsistent tab rendering, not absence of a design system.
- Research: USWDS design tokens and components (https://designsystem.digital.gov/design-tokens/ and https://designsystem.digital.gov/documentation/); W3C APG tabs (https://www.w3.org/WAI/ARIA/apg/patterns/tabs/); NN/g tab usability guidance (https://www.nngroup.com/articles/tabs-used-right/). Follow native buttons, visible focus, explicit status, small category count, and one interactive behavior per component.

## Design architecture
1. Semantic tokens: surfaces, text, action, success/warning/error/info, type, spacing, radius, focus, tap target, motion. Both themes consume the same semantic names; avoid new hard-coded values except defined provider/chart palettes.
2. Primitives: Button (primary/secondary/quiet/destructive, size and loading), Icon (named registry and accessible labeling), Badge, Card, ListRow, Tabs (same renderer/style/keyboard; layout variants only), Progress/ETA (measured work versus time estimate), Tooltip, Empty/Loading/Error states.
3. Compositions: RunningJob shared by Builder, My PRs and Reviews, normalized purpose/current action/model/elapsed/log/evidence; PR and review rows use shared fields and existing controls. Queued and waiting remain different states, not cosmetic variants of running.
4. Pages compose primitives; no page-specific component copy for the same behavior. First migrate in existing vanilla HTML/JS; split CSS/JS into modules only after the server packaging path and demo tests support them. Avoid a new framework or a full redesign while the release is active.

## Migration sequence
- First pass: shared tab button renderer and semantic control/tab tokens for all five tablists, common running-job purpose, shared Builder/My PRs row and evidence-based progress, reviews purpose label. My PRs only layout variant wraps enough counted tabs on narrow screens; no different component styling. Stable selected state and keyboard behavior.
- Next: extract all repeated button/badge/card/empty state markup to primitives, then consolidate visual CSS token aliases and remove repeated inline declarations. Keep per-context action semantics, destructive confirmation, and labels.
- Next: extract genuinely reused SVG icons into a registry; distinguish charts/branding. Normalize sizes and accessible names, not decorative icons for every control.
- Next: migrate all page-specific job/review/list rows to normalized components, compare screen snapshots at 1440 and 390 in light/dark, keyboard navigation, actual live/paused/empty/error values. Add inventory-based regression checks; change an individual component rather than edit multiple pages.
- Finally: split the single page safely across modules; validate desktop packaged app, web and phone, preserve deep links, existing user switches, fallback for older brains and no new network dependency.

## Acceptance rule
A change is not done if the same semantic component looks/behaves differently elsewhere without an intentional context-specific variant. Record the before/after UX, verify real user data and demo, avoid false running/percent/ETA, leave no hidden critical state. Do not abruptly alter scheduling under a UI refactor.
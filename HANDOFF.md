# webnbs handoff

## Goal

Completely overturn and rewrite webnbs from zero instead of layering incremental patches over the old implementation. The current focus is the whole interface and interaction design, derived from the model rather than carried over from MiauNoteBlock or the legacy webnbs UI, and kept visually and behaviourally consistent with the latest Blender 5.3 interface: one dark theme, one shared component set, flat widget fills, selection blue, square checkboxes, full-height numeric sliders, Blender menus/dialogs/panels, and model-driven editing interactions. Core formats, audio and the tested track formatter stay unless their design blocks the rewrite.

## What changed

- **Full interface rewrite**: removed the legacy Fluent/VSCode stylesheet stack (`src/styles/legacy/`, `theme.css`, the `blender.css` override layer, 13k+ lines) and replaced it with one Blender 5.3-derived design system:
  - `src/styles/tokens.css` and `base.css` own the palette, geometry, fonts, reset and scrollbars.
  - `src/ui/primitives/primitives.css` owns the shared widget set (buttons, fields, number wells, sliders, checkboxes, radios, selects, panels, dialogs, menus, tabs, toasts, colour picker).
  - `src/ui/pages/nbs/nbs.css`, `src/ui/pages/library/library.css`, `src/ui/pages/settings/settings-page.css`, `src/ui/pages/piano/piano-window.css`, `src/ui/dialogs/{dialogs,settings,midi-dialog}.css`, `src/ui/shell/{shell,rail,hint,assist}.css` are fresh surface sheets; no legacy sheets or `!important` override wars remain.
- **Shell and pages rebuilt**:
  - Library is a full editor with a shared 28px header, left file browser and right song inspector; metadata uses `TextField`, `NumberField`, `Checkbox`, `IconButton`.
  - Settings is a full editor with shared header, category directory and shared `SettingsBody`.
  - Creation assist panel rebuilt on shared `Tabs`, `Button`, `IconButton`, `NumberField`, `Toggle` primitives.
  - NBS header/status/rail already use the new primitives; Track settings panel widened to 280px.
- **Blender component corrections**: widget outline aligned with Blender 5.3 `#3d3d3d`; checkbox/toggle now a Blender square with white tick instead of an iOS pill; slider is a full-height filled numeric slider; danger buttons use regular widget fill with red text; panel outlines are subtle white alpha; tabs/menus use Blender fills.
- **UI interaction model** (from earlier commits): tracks are persisted containers, layers are derived rows; global panel uses pure sticky labels; marquee replaces/adds/subtracts via one cell model; track view is scoped layer view with settings inspector, growth rows and model-derived vertical drag (track reassignment globally, transpose in track view).
- **Track formatter**: unified minimum chain-cover min-cost-flow over notes and clips in `src/core/tracks/format.ts`, documented with theory and verified corpus facts.
- Stale "legacy/ported/previous editor" design provenance wording removed from dialog TSX, roll engine docs and NBS page code; behavior and IDs unchanged.
- Deleted old `HANDOFF.md` and `HANDOFF-blender-ui.md`; this file replaces them.

## Current state

- `npx tsc --noEmit` and `npx vite build` pass.
- Verification probes live in `/tmp` (not committed): `/tmp/rewrite-verify.mjs` 12/12, `/tmp/rewrite-shots*.mjs`, `/tmp/redesign-dialogs.mjs`, `/tmp/wnbs-final-verify.mjs` (clip-selector probe updated late).
- Dev server: `http://127.0.0.1:5173`; restart with `nohup ./node_modules/.bin/vite --host 127.0.0.1 --port 5173 --strictPort >> /tmp/webnbs-vite.log 2>&1 &`.
- Git: several local commits ahead of `origin/main` (`38f9672`, `7913d30`, plus this handoff commit). **Do not push** until the user asks.
- `AGENTS.md` was restored to `origin/main`; the user has not approved rewriting its undocumented changes.

## Next steps

1. Finish the Blender 5.3 component audit: check every primitive against the installed Blender UI (buttons, fields, selects, checkboxes, radios, sliders, tabs, menus, panels, dialogs, colour picker) and fix remaining mismatches in geometry, fills, outlines, spacing and states.
2. Smoke-test and polish the remaining screens after the primitive refresh: Settings General/Editor/Display/Personalization, all dialogs (Find, Sustain, Clear Sustain, Pitch Shift, Arpeggio, Instrument, Audio Import, MIDI Import, Lyrics Quick, Confirm, Shortcuts, Performance Setup), Library empty/song states, Piano page, NBS Global/Track views and mobile layouts.
3. Re-run clip add/remove and track context-menu checks after the probe selector fix; keep `/tmp/rewrite-verify.mjs` and the CDP probes green.
4. Continue rewriting the roll engine interaction layer around the model-first rules (tracks as growable containers, layers as derived rows, explicit axis priority, unified marquee/placement) instead of extending the remaining prototype code.
5. Decide whether to tune the track formatter search constants (`NEAR_WIDTH`, `IDENTITY_WIDTH`); W32 improves energy from 7,175,216 to 7,094,056 at higher runtime. Do not change them without measuring runtime and the corpus checks.
6. Replace remaining native browser tooltips/title attributes with the shared tooltip visual style if the user wants full Blender parity.
7. Only after user review: audit and update `AGENTS.md` (keep its current rules intact until explicitly approved), update any docs, and keep commits/pushes aligned with the user's instructions.

## Known follow-ups

- Verify remaining dialogs/screens visually against Blender 5.3 after the primitive refresh (settings General tab with checkbox controls, Find, Sustain/Arpeggio/Pitch, MIDI import, Lyrics quick, piano chrome, mobile).
- NBS coordinate/track settings probe's clip test was adjusted late; smoke-test clip add/remove and context actions once more.
- Format search constants in `src/core/tracks/format.ts` remain `NEAR_WIDTH=16`, `IDENTITY_WIDTH=8`; W32 gives better energy (7,094,056 vs 7,175,216) at higher runtime if the user prioritises quality.
- Remaining native browser tooltips / textarea grip are still native; no custom tooltip primitive yet.
- The roll engine still uses a large prototype implementation; further interaction rewrites should follow the model-first rules rather than patching legacy semantics.

## Verification commands

```bash
cd /home/cmy/Desktop/webnbs
npx tsc --noEmit
npx vite build
node /tmp/rewrite-verify.mjs
/usr/bin/chromium --headless=new --remote-debugging-port=9365 --user-data-dir=/tmp/... --mute-audio --no-first-run about:blank
```

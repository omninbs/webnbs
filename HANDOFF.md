# webnbs Handoff

This file is the session handoff for the track-model refactor and interaction work. Read
`AGENTS.md` first: it is the authoritative design and working-rules document for this repository.
This file records state, facts, unfinished work, and the next steps for a stronger machine.

## Snapshot

- Repository: `/home/cmy/webnbs`
- Branch: `main`
- Remote: `origin` = `git@github.com:omninbs/webnbs.git`
- Parent of the current work: `c634c2b` (`wip: feed hints and document ui rules`)
- Single commit ahead of remote: `wip: complete track model and views` (amended to include this file)
- Expected status before handoff: `## main...origin/main [ahead 1]`, clean worktree
- **Do not push until the user has reviewed this document and approved.**
- No tests were added to the repository. Verification used temporary probes under `/tmp`; they may
  be gone after a reboot or `/tmp` cleanup.

The user will review this file, then move development to a better device. The current host also
runs a Minecraft Fabric server and has tight memory. Do not run heavy corpus analysis on that host
while the server is running; the last attempt coincided with a server crash / resource exhaustion.

## What Was Done In This Session

The project was refactored from persisted NBS-style layers to persisted tracks, with derived display
layers. The work includes:

- Track/clip data model and song operations in `src/core/song`.
- New track models in `src/core/tracks`:
  - `extent.ts`: track bounding boxes over notes and mapped clip extents.
  - `dependency.ts`: legal clip sources, referrers, acyclicity, typed clip graph error.
  - `format.ts`: deterministic track-to-layer interval formatter.
  - `resolve.ts`: recursive clip resolution for playback/export.
  - `view.ts`: derived row views (`viewSong`, `viewTrack`) plus first-row and row-to-track helpers.
- Track-aware edit operations in `src/core/edit/ops.ts` with exact inverses and clip graph validation.
- Project and draft format version 2 in `src/core/project`, `src/engine/io/storage.ts`, and app stores.
- NBS and MIDI adapters rewritten around tracks and resolved clips.
- Compression and assist transforms adapted to track ids; removed persisted-layer assumptions.
- Track commands replacing layer commands (`src/app/commands/tracks.ts`; old `layers.ts` removed).
- Shared note editing path in `src/app/editing/notes.ts`; track-scoped editing and view scope.
- NBS view session state in `src/app/store/nbsView.ts`: Global view or one track view, dropdown order
  Global, exposed tracks in order, then hidden template tracks in track order.
- Global view UI: separator rows, read-only secondary derived rows, track controls on primary rows,
  track select-all, track rename/volume/mute/solo/expose/delete/reorder paths.
- Track view UI: `src/ui/pages/nbs/TrackSettingsPanel.tsx` plus embedded `PianoSurface`; settings
  include name, volume, pan, mute, exposed, delete, legal-source clip list, add clip and remove clip.
- Shared piano surface: `src/ui/pages/piano/PianoSurface.tsx`; `PianoPage.tsx` is now a thin wrapper.
  Global piano state previews exposed tracks read-only; Track piano state edits only its track.
- Derived interaction changes in `src/engine/roll/piano-gestures.ts` and `piano-window.ts`:
  - Horizontal drag changes tick and wins over transposition.
  - Vertical drag transposes in Track view; an axis locks for the duration of one gesture.
  - Transposition previews the grabbed note at the new key with its own instrument, velocity, pan
    and detune; keyboard transposition previews the anchor note too.
  - Commands `edit.transposeUp/Down` and assist pitch shift audition the selected anchor.
- Multiplicity marker in piano painting: notes sharing one visible cell show an `xN` pill.
- Global roll move no longer deletes covered notes; tracks are multisets.
- `README.md` / `package.json` untouched; package version and name remain unchanged.

## Current Design Facts

Read `AGENTS.md` for the full contract. The following are the implementation-critical points.

### Data model

- `Song.tracks` is the only persisted note container. `Layer` does not exist in document data,
  undo state, or `.wnbs`.
- A `Note` has `id`, `tick`, `instrument`, `key`, `velocity`, `pan`, `detune`. A note has no layer
  or track field. Negative and fractional ticks are legal in the model and `.wnbs`.
- A `Clip` has `id`, `tick`, `source`. A track's own timeline starts at tick 0.
- A `Track` has `id`, `name`, `volume`, `pan`, `muted`, `exposed`, `notes`, `clips`.
- `exposed: false` is a hidden template track: reachable in the NBS dropdown and usable as a clip
  source, but excluded from Global view, playback/export arrangement, and top-level NBS export.
- Solo, view state, cameras, formatted rows, and resolved notes are session/derived state and never
  enter undo or project files.

### Extent, clips and resolution

- A note occupies `[tick, tick + 1)`.
- `extent(T)` is the minimal bounding box of own note intervals and mapped clip intervals.
- A clip at `c.tick` referencing `S` contributes
  `[c.tick + extent(S).start, c.tick + extent(S).end)`. A clip cannot be resized. An empty source
  cannot be placed as a new clip; an existing clip whose source becomes empty contributes nothing
  and returns when the source gets notes.
- Clip source `B` is legal for new placement in host `A` when `B != A`, `A` is not reachable from
  `B` through dependency edges, and `extent(B)` exists. Reverse-edge traversal filters candidates in
  `O(V + E)`.
- `.wnbs` reads validate missing sources and cycles with a typed path error.
- Resolution recursively expands own notes and clips. Ancestor volume multiplies, pan offsets add,
  and a muted ancestor silences the chain. Playback uses exposed top-level tracks; Solo is a session
  set of top-level track ids.

### Formatting (current implementation)

`src/core/tracks/format.ts` is the one formatter; it is pure, deterministic and does not mutate
documents.

- Input items are notes as `[tick, tick + 1)` and clips as mapped source extents.
- Interval graphs are perfect: minimum layer count equals maximum simultaneous occupancy. The
  formatter processes items by start tick, reuses a free layer when possible, and opens a new layer
  only when every existing layer is busy. This layer count is optimal.
- Items are sorted by start tick; equal starts process notes higher key first, then lower notes,
  then clips, then id.
- Among free layers, affinity cost is:
  - different kind (note vs clip): `1000`;
  - different instrument: `1000`;
  - key distance for notes: `4 * min(abs(deltaKey), 24)`;
  - different clip source: `1000`;
  - equal-start pitch-order inversion: `500`;
  - tie: lower layer index.
- Only the edited track needs recomputation; complexity is `O(N * L)` per track with `L <= N`.
  Ids and selection stay stable across row changes.
- An empty track formats to no layers but keeps one placeholder row in Global view.

### Formats

- `.wnbs` version 2 is the only accepted project version. It stores tracks, notes, clips, exposed
  and extras. Writer key order and extra sorting are deterministic.
- Draft storage uses version 2 and loads back into the document model.
- NBS export writes exposed tracks only: resolve each top-level track, format resolved notes with
  the same formatter, fold nested settings into note fields, write top track metadata on wire
  layers. Negative ticks are dropped with warning; fractional ticks are quantised with warning;
  duplicate wire notes are skipped with warning.
- NBS import merges contiguous layers that share a trimmed non-empty name, volume, pan and muted
  flag into one track; blank-named layers stay separate. NBS cannot carry clips, nesting, exposed
  state, negative ticks, or expansion history.
- MIDI import maps voices/channels to tracks; MIDI export writes exposed resolved tracks.

### Views and editing scope

- `app/store/nbsView.ts` owns session state:
  - `nbsView` is `{ mode: 'global' }` or `{ mode: 'track', trackId }`.
  - `scopedTrackId()` returns the track id in Track view or `null` in Global view.
  - `trackInScope(trackId)` is the one scope rule: the viewed track in Track view, exposed tracks
    in Global view.
  - Opening a document resets to Global; deleting the viewed track falls back to Global.
- Editing commands, select all, clipboard, assist transforms, and find-selection use the current
  view scope. Hidden templates are edited only by entering their track view.
- Find reveal switches to the owner track view when the match is hidden or belongs to another
  track; find select-all keeps only matches in the current scope.
- Global view rows include separator rows between exposed tracks. Secondary derived rows are
  read-only; the primary row carries track controls. `trackAtRow(view, row, fromRow)` redirects a
  separator drag to the nearest real row in the drag direction; a bare separator has no target.
- Track view shows a pitch axis, piano gutter, ruler and velocity lane through `PianoSurface`;
  derived layer rows are not shown. Vertical drag transposes; horizontal drag changes tick;
  horizontal has priority and the gesture locks an axis; transposition auditions the grabbed note.

## Verification Already Performed

Recorded on the pre-handoff worktree:

- `npx tsc --noEmit`: passed.
- `npx vite build`: passed. Known non-fatal warning:
  `[INEFFECTIVE_DYNAMIC_IMPORT] src/app/commands/project.ts is dynamically imported by
  src/app/commands/actions.ts but also statically imported by src/main.tsx`.
- Core probes (`/tmp/probe-core.mjs`, `/tmp/probe-extended.mjs`) passed the checks for:
  layer count = max occupancy, extents, legal sources, cycle rejection, gains, muted resolution,
  project roundtrip, NBS roundtrip, fractional project ticks, empty-source behavior, cycle extent,
  clip removal/undo, NBS quantisation warnings.
  - Note: the probe log line `undo restores source? false` is not yet treated as a bug. That probe
    checks the target track (`src`) after undo, while the inverse returns the note to its original
    track (`t1`); re-check the probe expectation before changing core ops.
- Browser CDP smoke passed with headless Chromium:
  - Resume draft -> NBS Global view; dropdown order `Global view`, `Lead`, `Bed`, `Template`.
  - Open track views, settings panel, embedded canvas, clip list; open piano page.
  - Track view select-all selected only the viewed track; Global select-all selected only exposed
    tracks (hidden Template excluded).
  - Adding two notes at an occupied tick/key increased the track multiset; it did not replace.
  - Transpose command changed the selected Lead note only; Bed remained unchanged.
  - Find reveal switched from Lead to the match's Bed track view.
  - No console errors in these runs.
- Gesture probe (direct fake scene):
  - Horizontal drag with slight vertical component -> `move(ids, 2, 0)`, no transposed preview.
  - Vertical drag -> `move(ids, 0, 2)` plus previews at key 45 then 47 carrying velocity 80, pan
    120, detune 5.
  - Keyboard ArrowUp -> preview at key 46 and `move(ids, 0, 1)`.
- Temporary probe files are not committed and `/tmp` may be empty on the next device.

## Corpus Structural Research

The corpus used was NyaaNBS: 228 songs, 1,023,466 notes, 10,658 wire layers. The clone was under
`/tmp/nyaanbs`; `/tmp` was cleared or lost after the host incident, so re-fetch it on the new device.
The analysis parser read `.nbs` headers, layers and notes directly. A "merged track" in these facts
means the current NBS-import convention: contiguous layers with the same trimmed non-empty name,
disabled flag, volume and pan are one track; blank-named layers are separate. Layer-only facts use
the original wire layers. The corpus has no clips, nesting, exposed flags or negative ticks.

### Global facts

- Wire layers: 10,658 total, 6,420 empty, 2,600 named, 8,058 blank; 228 songs; 46.7 layers/song
  on average against 18.6 used; 160 songs have repeated layer names; 35.2% of used layers contain
  more than one instrument; 41.9% of same-name chord order was strictly ascending in the earlier
  coarse pass.
- Merged-track universe: 3,183 non-empty merged tracks, 4,238 used original layers.
- 2,766 merged tracks (86.9%) are monophonic in the sense of maximum simultaneous note count 1;
  they hold 659,984 notes (64.5%).
- 417 merged tracks (13.1%) have maximum chord size > 1; they hold 363,482 notes (35.5%).
- Max-chord distribution of merged tracks:
  `1: 2766, 2: 157, 3: 109, 4: 77, 5: 39, 6: 19, 7: 8, 8: 5, 11: 1, 12: 1, 18: 1`.
- Merged-track note count: max 12,702; p99 2,132; p99.9 4,382.
- Duplicate `(tick, layer)` note cells in the corpus: 0.

### Temporal shape within tracks

- Coverage = distinct played ticks / extent ticks: merged tracks mean 13.3%, median 10.3%.
- 99.0% of merged tracks contain at least one internal gap; gap length median 3 ticks, p90 11,
  p99 71.
- Mean contiguous segments per merged track 258.1; median 166; p90 613; p99 1,228; max 3,350.
- Only 7.3% of merged tracks start at tick 0; 0% start negative (NBS cannot encode negatives).
- At the song level, the song extent is covered by any note only 39.4% of ticks on average
  (median 37.6%).
- Tracks are therefore long sparse bounding boxes with short active bursts and long rests.

### Polyphony and chords

- Merged-track max polyphony: mean 1.31, median 1, p90 2, p99 6, max 18.
- Of 869,435 chord-bearing ticks in merged tracks:
  - size 1: 772,843 ticks (88.9% of ticks, 75.5% of notes);
  - size 2: 58,163 ticks (6.7%, 11.4% of notes);
  - size 3: 26,052 ticks (3.0%, 7.6% of notes);
  - size 4: 9,098 ticks (1.0%, 3.6% of notes);
  - size 5: 2,141 ticks (0.2%, 1.0% of notes);
  - larger sizes are rare (size 6: 519 ticks, size >=7: under 0.1% of ticks).
- Average multi-note tick share per merged track is 6.4%; average singleton tick share is 93.6%.
- Across 96,592 multi-note chord ticks, original layer-sorted key order was ascending 35.2%,
  descending 33.9%, other 30.9%; contiguous original layers accounted for 87.5% of chords.
  There is no strong universal ascending/descending chord convention in the corpus.

### Cross-track distribution

- Mean 14.0 merged tracks per song, median 14, p90 26, max 38.
- Note share of the busiest track: mean 38.1%, median 24.3%.
- Note share of the top three tracks: mean 59.2%, median 51.0%.
- At note-bearing ticks, active-track count mean 3.2, median 3.2; distribution of active tracks:
  1: 42.1%, 2: 12.9%, 3: 10.2%, 4: 8.3%, 5: 6.5%, 6: 5.3%, 7: 4.1%, 8: 3.4%; max 24.
- Notes are concentrated in relatively few active tracks, with sparse vertical overlap.

### Note-to-note transition structure

Original same-layer consecutive transitions vs latest-note-on-another-layer cross pairs:

| Feature | Same original layer | Cross layer |
| --- | --- | --- |
| Pairs analyzed | 1,019,228 | 1,329,601 |
| Same instrument | 93.0% | 49.6% |
| Same key | 46.3% | 10.1% |
| `abs(deltaKey) <= 2` | 66.7% | 23.8% |
| Mean `abs(deltaKey)` | 2.80 | 7.09 |

Gap-conditioned same-layer behavior:

| Gap bucket (ticks) | Pairs | Same inst | Same key | Mean abs delta |
| --- | --- | --- | --- | --- |
| 1 | 52,470 | 93.8% | 57.9% | 1.84 |
| 2 | 206,417 | 92.6% | 41.8% | 3.05 |
| 3 | 23,420 | 86.7% | 42.1% | 3.52 |
| 4-7 | 401,633 | 93.2% | 45.0% | 2.96 |
| 8-15 | 229,275 | 93.7% | 52.6% | 2.31 |
| 16-31 | 69,514 | 94.0% | 44.2% | 2.83 |
| 32-63 | 21,207 | 92.4% | 35.0% | 3.28 |
| 64-127 | 7,235 | 89.8% | 36.5% | 3.60 |
| 128+ | 8,057 | 85.2% | 36.3% | 4.11 |

- Within-layer pitch direction continuation (same sign on consecutive non-zero intervals) is only
  14.5% over 1,015,070 triples. Directional momentum is weak; repeated pitches and short intervals
  dominate.
- Same-instrument continuity remains high even across large gaps (85.2% at 128+ ticks); key
  proximity decays more (mean abs delta 1.84 at gap 1 to 4.11 at gap 128+).

### Rhythm and bar structure

- 72.9% of notes fall on a beat boundary (`tick % 4 == 0`); 22.0% fall on a bar boundary.
- Same-layer transitions within a bar (660,107 pairs): same instrument 93.1%, mean abs delta 2.71,
  abs delta <= 2 67.9%.
- Same-layer transitions crossing a bar boundary (359,121 pairs): same instrument 92.8%, mean abs
  delta 2.97, abs delta <= 2 64.6%.
- Cross-bar discontinuity is mild, not a hard reset.

### What These Facts Imply

1. Track formatting is mostly trivial in the NBS corpus: 86.9% of merged tracks are monophonic,
   and polyphony is overwhelmingly 2-3 notes. The quality of layer assignment still matters for
   the 417 polyphonic tracks holding 35.5% of notes, and for future clip intervals which can span
   many ticks.
2. Instrument continuity and key proximity are strongly supported by the data; same instrument
   jump is 93.0% vs 49.6% cross-layer, and mean key step is 2.8 vs 7.09 semitones.
3. Pitch-order inversion penalty `500` is not obviously supported by the corpus: original chord
   layer order is nearly evenly ascending/descending/other, while `500` is much larger than the
   maximum key term `4 * 24 = 96`. It needs an explicit experiment before keeping or retuning it.
4. Gap-conditioned affinity is a promising improvement: key matching on a layer last used thousands
   of ticks ago is weaker evidence than on a layer used last tick, while instrument continuity
   persists. Current formatter has no gap decay.
5. Bar-boundary continuity is slightly weaker; a small phrase-boundary term may be justified, but
   the effect is small (mean delta +0.26).
6. The structural experiment on full formatter variants was started in a temporary `/tmp` Python
   script but **did not complete** (tool timeout / host pressure). Do not cite formatter-variant
   numbers from that attempt. The earlier structural numbers above did complete before the host
   incident.

## Open Work And Next Steps

Priorities for the next device:

1. **Review and push gate**
   - Let the user read `HANDOFF.md` and approve.
   - Do not push before approval. The branch remains exactly one commit ahead of `origin/main`.
   - After approval, push the single ahead commit (which includes this handoff file unless the user
     asks to remove it).

2. **Restore a safe development environment**
   - On the new device: `npm install`; check `node --version`; run `npx tsc --noEmit` and
     `npx vite build`.
   - Re-fetch NyaaNBS corpus outside the production host; do not run all-corpus Python jobs on a
     machine running the Minecraft server.
   - Recreate lightweight probes as needed; do not commit throwaway probes or test files unless the
     user asks.

3. **Complete formatter research and improvement**
   - Build a reliable offline formatter evaluation harness (exact replica of `format.ts`, validated
     against TypeScript on samples) on the new device.
   - Complete the experiments that were planned but not finished:
     - Current greedy vs no-inversion / retuned inversion / retuned instrument and key weights.
     - Current greedy vs per-chord optimal matching and, for manageable tracks, global min-cost
       path cover / voice-leading formulation; note-only intervals have width 1, so layer count is
       max chord size and assignment is a chord-to-layer sequence problem.
     - Gap-decay and bar-boundary variants.
     - Stability under local edits (insert/move one note; how many layer assignments change).
     - Synthetic clip cases (long intervals, nested mapped extents, note/clip mixing) because NBS
       corpus has no clips.
   - Decide whether to change the formatter constants/algorithm based on measured continuity,
     stability, and deterministic behavior; if changed, update `format.ts`, `AGENTS.md` factual
     corpus section, and verify core probes.
   - Current constants are hypotheses, not validated optimal facts: instrument mismatch 1000,
     key weight 4 with cap 24, inversion 500.

4. **Finish UI / interaction items recorded in `AGENTS.md`**
   - Global view: spanning track-group panel across a track's derived rows (currently primary row
     carries controls; secondary rows are read-only, but panel does not literally span rows).
   - Global view: visible clip blocks, horizontal/vertical clip drag with dependency validation,
     double-click to source track, cross-track clip copy.
   - Track view: clip strip on the pitch surface (currently clips are listed/managed in the track
     settings panel, not selectable/movable in the grid).
   - Clip-aware selection, clipboard, and view/UI commands; `selectedClips` is not implemented in
     selection state yet.
   - Multiplicity marker is implemented in the piano painter (`xN` pill), but verify visual
     behavior in both Global preview and Track view after future painter changes.

5. **Known follow-ups / audit items**
   - Build warning: `project.ts` is both dynamically imported in `actions.ts` and statically
     imported by `main.tsx`; decide whether to make the import static or split paths.
   - `AGENTS.md` says `engine/roll` receives layout and ids only, while `PianoWindow` currently
     accepts `ViewSong` (which contains `tracks` and `instruments`; `instruments` is needed for
     register lookup). Audit/reshape this boundary if strict separation matters.
   - Verify the old probe line `undo restores source? false` with the corrected expectation (note
     returns to original track, not the move destination).
   - Check all 10 locale files for the new track/NBS view keys; English and Chinese are localized,
     other locales were filled in English. Follow the i18n rule: every locale is complete, no
     fallback or missing keys.
   - Re-run `npx tsc --noEmit`, `npx vite build`, and lightweight browser smoke on the new device.

## Verification / Tooling Notes For Continuation

- Typecheck is authoritative: `npx tsc --noEmit`.
- Build: `npx vite build` (dist is ignored by git).
- Dev server: `npx vite --host 127.0.0.1 --port 5173`.
- Headless Chromium available on the old host at `/usr/bin/chromium`; use CDP driven by Node
  WebSocket as in the previous smoke scripts. Do not rely on `/tmp/smoke*.mjs` remaining.
- Drag tests must use CDP `Input.dispatchMouseEvent`, not synthetic `PointerEvent` dispatch, because
  the canvas calls `setPointerCapture` and inactive pointers throw.
- To inspect the live app module state over CDP, import the exact Vite resource URL including its
  `?t=...` suffix. Importing `/src/app/store/document.ts` without the timestamp creates a separate
  module instance and shows the wrong song state.
- Screenshots force headless frames; inspect DOM (`#progress-time`) or canvas pixels for timing.
- Hard reload when runtime disagrees with source; stale Vite HMR modules are a known trap.
- Keep changes in the single ahead commit via `git commit --amend` until the user asks to push.
- Follow `AGENTS.md`: no `package.json` version/name changes without explicit approval, no runtime
  network/backend, dependency direction `core -> engine -> app -> ui`, one owner per concern,
  ASCII docs/comments, concise English doc comments, no new tests unless requested.

## Quick State Check On New Device

```bash
cd /path/to/webnbs
git status --short --branch       # expect clean, main...origin/main [ahead 1]
git log --oneline -2              # parent c634c2b, then wip: complete track model and views
npx tsc --noEmit
npx vite build
```

Read in this order:

1. `AGENTS.md` for rules and design.
2. `HANDOFF.md` for current state and open work.
3. `src/core/tracks/format.ts`, `view.ts`, `extent.ts`, `dependency.ts`, `resolve.ts`.
4. `src/core/edit/ops.ts`, `src/core/song/types.ts`, `src/core/song/song.ts`.
5. `src/app/store/nbsView.ts`, `src/app/store/selection.ts`, `src/app/editing/notes.ts`.
6. `src/engine/roll/piano-gestures.ts`, `piano-window.ts`, `piano-paint.ts`.
7. `src/ui/pages/nbs/roll-mount.ts`, `TrackSettingsPanel.tsx`, `PianoSurface.tsx`.

After the user approves and the commit is pushed, remove or update this handoff file if it is no
longer useful for the next session.

# UI specification — Blender-like shell for a note editor

The editor must read as a dense desktop DCC tool, not as a web page: flat dark surfaces, one-pixel
near-black separators, four-pixel corners, compact 20–24 px rows, and colour used only to carry
meaning. Every control either follows a rule below or does not ship.

Two sources of truth: `src/styles/theme.css` owns colours, radii, row sizes and type; this document
owns the layout rules and the pixel numbers that are not tokens. A component reads tokens and never
re-declares a colour. A new token is added only when a second component needs the same value.

## 1. Measurement ladder

| Thing | Value | Notes |
| --- | --- | --- |
| Control row | 22 px | one-line label + field |
| Panel header row | 20 px | section title, 11 px uppercase, letter-spacing .04em |
| Top bar | 26 px | menubar + transport + mode tabs |
| Status bar | 22 px | hints left, counters right |
| Dock width | 236 px left / 264 px right | fixed, no resizing in this phase |
| Widget height | 18 px | input, select, number, button |
| Icon button | 22×22 px | hit area 22, glyph 14 |
| Radius | 4 px widget, 3 px inline field, 6 px popover | |
| Gap | 4 px between controls, 8 px between groups, 12 px panel padding | |
| Canvas gutter (track column) | 168 px | rows of layer name, colour, mute, index |
| Canvas ruler | 24 px | bar/beat numbers, always visible |
| Track row height | 24 px | fixed for every row, no content-driven height |
| Note block | row height − 6 px tall, ≥ 4 px wide | never taller than its row, never crossing it |
| Piano key column | 64 px | white 64, black key inset 40 |

## 2. Colour roles

| Role | Token | Use |
| --- | --- | --- |
| Window | `--bg-window` | behind everything |
| Header | `--bg-header` | top bar, panel headers, ruler |
| Panel | `--bg-panel` | docks, dialogs |
| Editor | `--bg-editor` | canvas field |
| Inset | `--bg-inset` | input wells, scrollbar tracks, gutter |
| Widget | `--bg-widget` / `-hover` / `-active` | buttons, steppers, tabs |
| Accent | `--accent` `#4772b3` | selected row, active tab, focus ring, selection box |
| Text | `--text` / `--text-dim` / `--text-muted` | labels / units / disabled |
| Outline | `--line-strong` / `--line` / `--line-soft` | region border / row border / inner divider |

Contrast ladder inside the canvas is three steps and no more: tick < beat < bar. A row separator is
dimmer than a beat line. Nothing inside the canvas may be brighter than a note block.

| Canvas role | Token | Target |
| --- | --- | --- |
| Row even / odd | `--canvas-row-even` / `-odd` | 1.06:1 against editor, just perceptible |
| Tick line | `--canvas-tick` | barely visible, only at high zoom |
| Beat line | `--canvas-beat` | visible, never equal to bar |
| Bar line | `--canvas-bar` | the only strong vertical line |
| Playhead | `--playhead` | widest signal, 1 px + 1 px halo |
| Gutter | `--canvas-gutter` | same as `--bg-panel`, one `--line-strong` right border |

## 3. Regions

```
┌─ top bar 26 ────────────────────────────────────────────────┐
│ menubar │ transport │ mode tabs            │ locale │ icons │
├─ dock 236 ─┬─ canvas ──────────────────────┬─ dock 264 ─────┤
│ panel      │ ┌ ruler 24 ────────────────┐  │ panel          │
│ headers    │ │ gutter │ grid            │  │ header 20      │
│ rows 22    │ │ 168px  │ notes           │  │ row 22         │
│            │ └──────────────────────────┘  │                │
├─ status bar 22 ─────────────────────────────────────────────┤
│ edit mode │ hints                          │ counters      │
└─────────────────────────────────────────────────────────────┘
```

The canvas ruler and gutter are part of the canvas surface, painted by the engine, not DOM overlays:
scroll and zoom must stay in one coordinate space. The gutter is opaque and clips the grid.

## 4. Widget contracts

| Widget | Rest | Hover | Active / focus |
| --- | --- | --- | --- |
| Button | `--bg-widget`, 1 px `--line`, 4 px radius | `--bg-widget-hover` | accent fill, white text |
| Icon button | transparent, glyph `--text-dim` | `--bg-widget-hover`, glyph `--text` | accent glyph |
| Number field | inset well, text right-aligned, mono digits | 1 px `--line-soft` border | accent ring; steppers appear on hover |
| Slider | 5 px trough, 3 px filled portion in `--accent` | knob appears | knob 10 px, drag anywhere on the trough |
| Checkbox | 12 px box, 1 px border, tick 10 px | border `--text-muted` | accent fill |
| Select | same skin as number field, chevron right | border lit | open list on `--bg-raised`, 4 px radius, no shadow blur |
| Panel header | 20 px, uppercase 11 px, chevron left | chevron brightens | content collapses, header stays |
| Tab | 22 px, label 11 px | `--bg-widget-hover` | accent fill, 2 px accent underline |
| Dialog | `--bg-panel`, 1 px `--line-strong`, 6 px radius | — | scrim `--bg-scrim`, no blur |
| Toast | `--bg-raised`, 1 px `--line`, 4 px radius, bottom-right | — | tone colour on the left 2 px edge |

## 5. Text rules

- One font stack: 12 px labels, 11 px units and headers, 11 px mono for numbers, 10 px for ruler
  ticks and note labels.
- Values right-align in fields; labels left-align; units sit in `--text-muted` after the value.
- Never truncate a label with an ellipsis in a dock: wrap the row instead, or shorten the label in
  the locale table. `Time signature` must never render as `Time sign…`.
- All strings come from `app/i18n`; no literal English in components.

## 6. Interaction rules

| Gesture | Canvas behaviour |
| --- | --- |
| Left press on a note | select it; drag moves the selection by whole ticks and rows |
| Left press on empty grid | draw mode: insert a note and keep it selected; select mode: start a marquee |
| Left drag on empty grid, draw mode | paint notes at every visited cell |
| Right press | context menu (layer mute, note delete, fit) |
| Middle drag / space + left drag | pan |
| Wheel | vertical scroll; Shift + wheel horizontal; Ctrl + wheel zoom at pointer |
| `Delete` / `Backspace` | delete selection as one undo step |
| `F` | fit content |
| `Space` | play / stop |
| `Esc` | leave marquee, clear selection |

Every mutation goes through a command in `app/commands`; the canvas never writes a store directly.

## 7. Acceptance

A change is accepted when all of these hold, checked on a 1440×900 screenshot of a song with three
layers and 32 notes (`node scripts/shot.mjs /tmp/check.png --song probe`):

1. Rows are evenly spaced 24 px, notes sit inside their own row and are never clipped by the ruler.
2. Three vertical line weights are distinguishable at 100 % zoom, and no line is brighter than a note.
3. The ruler shows bar numbers; the first bar starts exactly where the grid starts, at the gutter edge.
4. Every dock label is fully visible; no ellipsis, no overflow, no clipped value.
5. The surface between the last track row and the status bar is inert: no grid lines, no notes.

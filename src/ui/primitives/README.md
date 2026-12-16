# WebNBS primitives

A Blender 5.3-styled internal component library that every page and dialog composes from. A
surface never styles a native control directly and never keeps a second copy of a control's value.

## Contract

- Components are controlled: values come in as props and changes leave through callbacks.
- Only transient presentation state (open popup, draft text, drag/edit state) lives in a component.
- No component imports a store, translation layer or surface stylesheet. User-facing text, labels
  and options are passed in by the caller; the icon vocabulary lives in `src/app/icons`.
- `id`, `class`, `title`, `ariaLabel`, `disabled` and `attrs` (`data-*` / `aria-*`) pass through
  consistently. A surface uses `attrs` instead of adding one-off props.
- `ControlSize` is `'md'` (default, 20px) or `'sm'` (18px); both map to shared geometry tokens.
- Icons are named by `IconName`; only `Icon` resolves a name to a drawing.
- Every flat widget is built from `.p-widget`: #545454 fill, #3d3d3d outline, 4px corners, accent
  selection. Dark inset fields use #1d1d1d. Menus use the near-black #181818 surface.
- State selectors use `:where()` disabled guards so a surface can adjust a primitive without a
  specificity war; importing the library loads `primitives.css`.

## Layout

- `FieldRow`: label + fluid control area + optional suffix/hint; `inline` for property panels,
  `stacked` for dialog forms, plus `indent`, `disabled` and an empty `label` spacer for actions.
- `Section`: always-visible titled group with optional description and header actions.
- `Panel`: fixed dock surface with a header and scrolling body; panels never fold.
- `ListItem`: icon, two-line label block and trailing readout with selected/disabled states.
- `Tabs`: horizontal Blender tab strip or vertical/horizontal `nav` list with roving focus.
- `SegmentedControl`: row of flat option buttons (single choice), `fill`/`wrap` variants.
- `Menu`, `MenuItem`, `MenuSeparator`: popup commands with icons, shortcuts, checked rows, roving
  keyboard focus and disabled refusal rows.

## Controls and variants

- `Button`: `default`, `primary`, `ghost`, `danger`, `menu` (with trailing caret); `pressed`
  toggle; `softDisabled` keeps a refusal clickable.
- `IconButton`: square icon-only sibling (`ghost` default for headers; `default`/`primary`/
  `danger` also available).
- `NumberField`: Blender numeric widget with two variants: plain `field` and `slider`. A one-sided
  slider fills from its minimum; a signed range shows magnitude from the outer edge instead of
  starting at the centre: positive values fill rightwards from the left edge, and negative values
  fill leftwards from the right edge, in one accent fill colour (`origin` sets the neutral point,
  zero by default). Click enters text edit in a dark inset field; horizontal drag scrubs and locks
  the pointer so the cursor does not travel; arrows step (Shift x10, Alt x0.1); Enter/blur commits,
  Escape cancels; typing clamps to `min`/`max` and reports invalid input through `onInvalid`; typed
  text also accepts arithmetic expressions with `pi` (ASCII or the Unicode pi glyph), `tau`, `e`,
  `+ - * / ^` and parentheses, so a pan can be entered as `pi/2` or `-pi/2`; optional `suffix` unit
  sits inside the centered value.
- `TextField` / `TextArea`: dark inset fields with `mono`, `readOnly`, `invalid`, sizes and draft
  commit via caller callbacks.
- `Checkbox`: 16px Blender square with crisp tick and `indeterminate` mixed state.
- `Radio`: 16px circular sibling sharing the checkbox inset/selection treatment.
- `Select`: widget trigger over a root-mounted listbox; option icons, selected check marker,
  disabled skipping, type-safe keyboard navigation and shared popup placement.
- `ColorPicker`: colour-well field (or custom trigger children) opening a Blender-style picker
  with SV square, vertical hue strip and hex field; keyboard adjustable SV/hue. `ColorSwatch`
  covers inline swatches and selectable swatch rows.
- `Dialog`: modal frame with header, close button, scrolling body, footer, focus trap, stacked
  Escape, Enter primary submit and focus restoration.
- `ToastHost` / `ToastRow`: caller-owned status list with tone dots and optional dismiss.

## Adding a component

1. Keep the public contract in `ComponentProps` with a doc comment stating intent and contract.
2. Build the control from `.p-widget`/`.p-input` and `--b-*`/`--u*` tokens; never add a raw surface
   colour outside the colour picker's functional spectrum.
3. Export it from `index.ts`; consumers never import the stylesheet.
4. Reuse `placePopup` and `nextEnabledIndex` for anchored popups and roving keyboard navigation.

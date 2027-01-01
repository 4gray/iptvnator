---
name: IPTVnator Player
description: A calm, dense player workspace where colour belongs to the picture and to what is selected.
colors:
  selection-blue-dark: "#78adff"
  selection-text-dark: "#a9caff"
  on-selection-dark: "#071225"
  focus-ring-dark: "#8cbaff"
  selection-blue-light: "#2f7bff"
  selection-text-light: "#164fa3"
  on-selection-light: "#eef4ff"
  focus-ring-light: "#1d63e0"
  shell-graphite: "#0d0f12"
  rail-graphite: "#111318"
  content-graphite: "#161a22"
  widget-graphite: "#1e2330"
  widget-header-graphite: "#232840"
  card-hover-graphite: "#252b3a"
  heading-mist: "#d8dce8"
  on-surface-mist: "#e6e1e5"
  muted-steel: "#a1aabd"
  body-steel: "#8b93a8"
  secondary-fill-dark: "rgba(230, 225, 229, 0.10)"
  hairline-dark: "rgba(255, 255, 255, 0.10)"
  shell-fog: "#eef0f3"
  content-fog: "#f5f6f8"
  widget-white: "#ffffff"
  widget-header-white: "#fafbfc"
  card-hover-fog: "#f0f2f5"
  heading-ink: "#1a1d23"
  body-slate: "#4a5060"
  muted-slate: "#535d6d"
  secondary-fill-light: "rgba(29, 27, 30, 0.10)"
  hairline-light: "rgba(0, 0, 0, 0.12)"
  cta-ink: "#1a1d23"
  cta-paper: "#f2f4f8"
  live-red-dark: "#ff8f8f"
  live-red-light: "#d12c2c"
  success-dark: "#4ade80"
  success-light: "#15803d"
  warning-dark: "#fbbf24"
  warning-light: "#8a5300"
  danger-dark: "#ff8d9b"
  danger-light: "#b3261e"
  info-dark: "#8ab8ff"
  info-light: "#1a56b8"
  provider-xtream: "#2f7bff"
  provider-stalker: "#10b981"
  provider-m3u: "#d97706"
  rating-gold-dark: "#ffcf5c"
  rating-gold-light: "#7a4a00"
  video-black: "#000000"
  player-accent: "#4f8eff"
typography:
  display:
    fontFamily: "'Inter Variable', Inter, system-ui, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 700
  heading:
    fontFamily: "'Inter Variable', Inter, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
  section-title:
    fontFamily: "'Inter Variable', Inter, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 600
  title:
    fontFamily: "'Inter Variable', Inter, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
  body:
    fontFamily: "'Inter Variable', Inter, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
  label:
    fontFamily: "'Inter Variable', Inter, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
  caption:
    fontFamily: "'Inter Variable', Inter, system-ui, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 500
  mono:
    fontFamily: "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
rounded:
  2xs: "2px"
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "12px"
  2xl: "14px"
  3xl: "16px"
  4xl: "20px"
  full: "999px"
spacing:
  "0-5": "2px"
  "1": "4px"
  "1-5": "6px"
  "2": "8px"
  "2-5": "10px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
  "10": "40px"
  "12": "48px"
components:
  button-accent:
    backgroundColor: "{colors.selection-blue-dark}"
    textColor: "{colors.on-selection-dark}"
    typography: "{typography.title}"
    rounded: "{rounded.lg}"
    padding: "0 16px"
    height: "40px"
  button-accent-sm:
    backgroundColor: "{colors.selection-blue-dark}"
    textColor: "{colors.on-selection-dark}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-secondary:
    backgroundColor: "{colors.secondary-fill-dark}"
    textColor: "{colors.heading-mist}"
    typography: "{typography.title}"
    rounded: "{rounded.lg}"
    padding: "0 16px"
    height: "40px"
  button-ghost:
    textColor: "{colors.body-steel}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-ghost-hover:
    textColor: "{colors.heading-mist}"
  icon-button-ghost:
    textColor: "{colors.body-steel}"
    rounded: "{rounded.md}"
    size: "32px"
  button-cta:
    backgroundColor: "{colors.cta-paper}"
    textColor: "{colors.shell-graphite}"
    rounded: "{rounded.lg}"
    height: "40px"
  segmented-track:
    backgroundColor: "{colors.content-graphite}"
    rounded: "{rounded.lg}"
    padding: "2px"
    height: "32px"
  segment:
    textColor: "{colors.body-steel}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "26px"
  input-outlined:
    backgroundColor: "{colors.widget-graphite}"
    textColor: "{colors.heading-mist}"
    rounded: "{rounded.lg}"
  menu-panel:
    backgroundColor: "{colors.widget-graphite}"
    rounded: "{rounded.lg}"
    padding: "6px"
    width: "240px"
  menu-item:
    textColor: "{colors.heading-mist}"
    rounded: "{rounded.sm}"
    padding: "0 10px"
    height: "36px"
  dialog:
    backgroundColor: "{colors.widget-graphite}"
    textColor: "{colors.heading-mist}"
    rounded: "{rounded.3xl}"
  floating-panel:
    backgroundColor: "{colors.widget-graphite}"
    rounded: "{rounded.xl}"
  channel-row:
    textColor: "{colors.heading-mist}"
    rounded: "{rounded.xl}"
    padding: "8px 10px 8px 12px"
    height: "68px"
  channel-row-compact:
    rounded: "{rounded.xl}"
    height: "52px"
  channel-row-hover:
    backgroundColor: "{colors.card-hover-graphite}"
  channel-row-selected:
    textColor: "{colors.selection-text-dark}"
  progress-track:
    rounded: "{rounded.full}"
    height: "6px"
  progress-fill:
    backgroundColor: "{colors.selection-blue-dark}"
    rounded: "{rounded.full}"
  rail:
    backgroundColor: "{colors.rail-graphite}"
    width: "60px"
---

# Design System: IPTVnator Player

<!--
Scope: the primary Angular application in apps/web (Electron renderer and PWA).
Product context lives in ./PRODUCT.md. The TV client (apps/tv) keeps its own
scale in apps/tv/src/tokens.css and is NOT governed by this file.

Source of truth, in order: the shipped tokens (apps/web/src/m3-theme.scss,
apps/web/src/_theme-palettes.scss, libs/ui/styles/_scales.scss,
libs/ui/styles/_app-controls.scss), then the behavioural contracts in
docs/architecture/iptvnator-ui-guidelines.md, then this file. Frontmatter values
mirror the default Dark and Light presets; components read `--app-*` custom
properties, never these literals. When the code and this file disagree, the code
wins and this file is updated in the same change.
-->

## Overview

**Creative North Star: "The Quiet Projection Booth"**

IPTVnator is the room around the picture. The room is calm, dark graphite (or
flat daylight paper in the light presets), dense with controls the operator
knows by hand, and almost colourless. Colour is spent on two things only: the
artwork and video the user brought, and the one item they have chosen. A
selected channel, the current programme and the active nav entry all glow with
the same soft blue; everything else stays quiet until touched.

This is an Operate surface. People scan hundreds of channels, jump between
providers and come back to resume something; the interface earns trust through
precision, consistency and speed, not decoration. Density is a feature: rows are
compact, type is small and firm, and the hierarchy comes from weight, tint and
placement rather than size jumps or ornament. Brand lives in exact details: the
selection glow, the 10px corners, the square ghost icon buttons, the restrained
progress sheen.

Dark and light are two intentionally different rooms, not one palette inverted.
Dark presets may be deeper, slightly translucent and cinematic, with stepped
graphite layers. Light presets are flat and clean, white cards on fog, selection
read as an outline plus soft tint, never as a solid slab. Seven presets ship
(Light, Dark, Cream, Mocha, Night Owl, Black OLED, High Contrast) plus an
optional user accent; every rule here is expressed through tokens so it holds in
all of them.

**Key Characteristics:**

- Graphite or fog surfaces in 3–4 tonal steps; depth through tone, not shadow.
- One accent role (the selection blue, or the preset's/user's accent) for
  selection, focus, progress and the single primary action.
- Inter Variable at 11–15px for nearly everything; four weights only.
- 10px is the house corner; icon buttons are rounded squares, never circles.
- Video is always black and its overlays own a fixed light-on-dark palette.
- Empty, error and offline states are plain: a tile icon, a heading, one line,
  at most two actions.

## Colors

A near-monochrome graphite (or fog) room with a single blue voice and a small,
strictly semantic status set.

### Primary

- **Selection Blue** (dark `#78adff`, light `#2f7bff`; `--app-selection-color`):
  the only accent. Selection fills and borders (always via the derived
  `--app-selection-surface`, `-surface-strong`, `-border` and `-glow` mixes:
  14/22/52/34% in Light, 18/28/62/44% in Dark), watch progress in app chrome, caret and focused-field outline,
  and the fill of the single accent button. Cream, Mocha, Night Owl and High
  Contrast replace it with their own accent; a user accent replaces it at
  runtime with contrast-checked derived roles.
- **Selection Text** (dark `#a9caff`, light `#164fa3`): text that sits on a
  selection tint. Never put the raw selection blue on its own tint as text in
  light mode (3.3:1).
- **On Selection** (dark `#071225`, light `#eef4ff`): foreground on a solid
  selection fill. Never assume white.
- **Focus Ring** (dark `#8cbaff`, light `#1d63e0`): the keyboard focus ring and
  nothing else; deeper than the selection blue in light so it keeps 3:1 on
  every surface and tint.

### Secondary

- **Provider hues** (Xtream `#2f7bff`, Stalker `#10b981`, M3U `#d97706`, with
  lighter dark-mode variants): identify a source type on its icon and tag.
  They never mark selection or state.
- **Rating Gold** (dark `#ffcf5c`, light `#7a4a00`): the rating star only.

### Tertiary

- **Status set** (`--app-status-*`): success, warning, danger, info, live and
  expiry, each a text-grade hue that keeps 4.5:1 on its mode's surfaces and on
  a 10–16% tint of itself. Tints are built at the call site with
  `color-mix(in srgb, var(--app-status-…) N%, transparent)`. Live red marks
  on-air programme progress next to a LIVE marker; danger red marks failing
  sources and destructive actions as a tint, never a solid fill.

### Neutral

- **Shell Graphite / Fog** (`#0d0f12` / `#eef0f3`): the window frame behind
  rail and header.
- **Rail Graphite** (`#111318` / fog): the 60px navigation rail.
- **Content Graphite / Fog** (`#161a22` / `#f5f6f8`): the routed content
  surface; the detail hero scrim resolves to exactly this colour.
- **Widget Graphite / White** (`#1e2330` / `#ffffff`): cards, panels, menus,
  dialogs, inputs. Header strips step up to `#232840` / `#fafbfc`.
- **Card Hover** (`#252b3a` / `#f0f2f5`): neutral hover for rows and cards.
  Hover is never the selection colour.
- **Heading Mist / Ink** (`#d8dce8` / `#1a1d23`): titles and primary labels.
- **Body Steel / Slate** (`#8b93a8` / `#4a5060`) and **Muted** (`#a1aabd` /
  `#535d6d`): running text, metadata, eyebrows. Secondary text must still keep
  4.5:1.
- **Hairlines** (`--app-line-strong`, `--app-widget-header-border`,
  `--app-separator`): 1px boundaries for menus, dialogs, panels and rows.
  Written as `color-mix` of `--app-on-surface`, never as white `rgba()` (it
  vanishes on light).
- **CTA pair** (`--app-cta-bg/fg`): an inverted near-black/near-white button
  reserved for Save and hero calls to action.
- **Video Black** (`#000000`): every video viewport, in every theme.

### Named Rules

**The One Voice Rule.** Selection blue is the only accent in app chrome. Hover,
grouping, headers and decoration stay neutral; if a second hue appears it must
be a status, a provider identity or the rating star.

**The Token-Only Rule.** Components read `--app-*` tokens (Material-owned roles
may read `--mat-sys-*`). No hex literal, no `prefers-color-scheme` query, no
per-component preset condition. Theme switches through the body's
`.dark-theme` / `.light-theme` class and `data-app-theme`.

**The Fixed Stage Rule.** Video and its overlays never follow the app theme:
black viewport, the player's fixed `--pc-*` palette (accent `#4f8eff`), light
text on dark scrims, a 2px `--pc-text` focus outline.

## Typography

**Display Font:** Inter Variable (with Inter, system-ui, sans-serif)
**Body Font:** Inter Variable (same stack, via `--app-font-family`)
**Label/Mono Font:** JetBrains Mono (with ui-monospace, SF Mono, Menlo), 400–500
only, for URLs, identifiers and keyboard hints.

**Character:** one neutral, multilingual face (Latin, Cyrillic, Greek in one
family) set small and firm. Hierarchy comes from weight and ink, not from big
size jumps; the only large type is a detail hero title.

### Hierarchy

- **Display** (700, 36px): detail hero titles only.
- **Heading** (600, 18px): page and dialog headings; detail section headers.
  Settings page titles are 26px.
- **Section Title** (600, 15px): panel and section headings.
- **Title** (600, 14px): row and card titles; nav items are 14px at 500, 600
  when selected.
- **Body** (400, 13px): running text in dense panels; menu rows and toasts.
  Long descriptions cap at 56–74ch.
- **Label** (500, 12px): control labels, chips, secondary metadata.
- **Caption** (500, 11px): badges, counters, timestamps, eyebrows; uppercase
  section captions in menus and floating panels. 11px is the floor.

### Named Rules

**The Four Weights Rule.** Font weights are 400, 500, 600 or 700 and nothing
else; JetBrains Mono never above 500. CI enforces both.

**The Short Label Rule.** When a label does not fit a rail or chip, shorten the
translation key. Never shrink the type to make it fit.

**The rem Rule.** Sizes come from the `--app-text-*` scale in rem so they
follow the user's root font size; type roles come from the `_scales.scss`
mixins (`caption`, `label`, `body`, `title`, `section-title`, `heading`,
`display`, `mono`).

## Layout

The workspace is a fixed frame: a 60px icon-only rail (56px at intermediate
widths) on the shell colour, a header, and one routed content surface whose
top-left corner is painted as a notch rather than clipped. Live views add a
resizable categories rail and channel list beside the player; catalog views
are a responsive cover grid sized by the user's cover-size setting.

Spacing is a 4px scale (`--app-space-1` = 4px) with 2, 6 and 10px half steps
for dense rows. Typical rhythm: 8–12px inside rows and controls, 16px between a
header and its content, 24px card padding, 56px between detail sections.

Breakpoints (`libs/ui/styles/_breakpoints.scss`): phone-sm 480, phone 640,
compact 720, tablet 800, laptop 960, desktop 1100; heights short 400 and
compact 600. At 640px and below the rail becomes a top bar and side panels
become drawers. Components prefer container queries over the window width
(catalog headers wrap at a 640px pane, settings rows stack under 600px).

Dense rows are flexible, not fixed-width: the text column takes `min-width: 0`
with ellipsis, logos and trailing actions take `flex-shrink: 0`, and narrow
rows drop information in a declared priority order (end time, then logo, then
start time) while keeping the title, programme and actions.

**The One Scroller Rule.** Every pane has exactly one scroll owner. Headers and
toolbars stay put; only the list scrolls. Never let nested panes compete.

## Elevation & Depth

Depth is tonal first. Surfaces separate by stepping graphite (shell → rail →
content → widget) or by white cards on fog; most rows and cards are flat at
rest. Shadows are reserved for things that float above the page, and dark
themes rely on them even less (`--app-widget-shadow: none`).

### Shadow Vocabulary

- **Elev 1** (`0 1px 4px rgba(0,0,0,.55)`): thumbs and small marks over media.
- **Elev 2** (`0 6px 16px rgba(0,0,0,.12)`): a card's hover lift.
- **Elev 3** (`0 12px 32px rgba(0,0,0,.45)`): menus and hover popovers.
- **Elev 4** (`0 18px 40px rgba(0,0,0,.35)`): select panels and floating panels.
- **Elev 5** (`0 20px 60px rgba(0,0,0,.45)`): sheets and overlays.
- **Popover shadow** (dark `0 24px 70px rgba(0,0,0,.6)`, light
  `0 24px 70px rgba(15,20,28,.18)`): dialogs, the playlist switcher, floating
  panels, toasts.
- **Selection glow** (outer shadow in `--app-selection-glow`): selected rows,
  active channels and the current EPG card only.

### Named Rules

**The Flat-At-Rest Rule.** A surface gains shadow only when it floats (menu,
dialog, panel, toast) or responds to state (hover lift, selection glow).

**The Paint-the-Corner Rule.** Never put `border-radius`, `mask` or
`clip-path` on a scroller or on an ancestor of `backdrop-filter`, filters,
running animations or `will-change`; paint the corner instead. Each such clip
costs a full-size composited mask layer.

## Shapes

Gently rounded, never pill-shaped except where the object is a track or tag.
The house corner is 10px (`--app-radius-lg`): buttons, inputs, menu panels,
segmented tracks. Smaller controls step down to 8px (small buttons, icon
buttons, segments) and 6px (menu and select rows). Containers step up: channel
rows and floating panels 12px, dialogs 16px. Progress tracks and capsules are
full pills. Borders are 1px hairlines; there are no outlined buttons, no
decorative strokes and no vertical accent strips.

## Components

Every component is Angular Material behaviour wearing the IPTVnator kit: the
look comes from `mat.*-overrides()` on `--app-*` tokens in `libs/ui/styles`
(`_app-controls.scss`, `_nav-list.scss`, `_side-list.scss`), never from
per-component `::ng-deep`. Ripples are off everywhere; state layers are quiet
on-surface tints (hover 6–8%, pressed 10–12%). Disabled is the same control at
40% opacity.

### Buttons

- **Shape:** 10px corners at 40px (`md`), 8px at 32px (`sm`); label 14/13px at
  600, no tracking.
- **Accent:** the selection fill with the on-selection foreground. One per
  dialog, form, panel or empty state, never two side by side.
- **Secondary:** a neutral 10% on-surface tint with heading-colour text; the
  default for ordinary actions.
- **Ghost:** text in the body colour that turns heading colour on hover; for
  low-emphasis text actions.
- **Ghost icon:** a 32px rounded square (8px), 16px icon, no 48px touch target
  in dense chrome (44px on touch-critical actions and phone layouts). Every
  icon-only button has a translated `aria-label`; toggles use `aria-pressed`.
- **CTA:** the inverted near-black/near-white pair, reserved for Save and hero
  calls to action.
- **Destructive:** `.app-destructive-button`, a red tint with danger text,
  never a solid red fill.

### Chips

- **Style:** small secondary-tinted triggers showing an icon plus a short value
  ("Newest", "9.0+") at every width, with the full text in `aria-label` or a
  visually hidden span.
- **Tags:** neutral (`--app-neutral-tag-surface`) or danger tint; provider tags
  use the provider hue on its icon.

### Cards / Containers

- **Corner Style:** 12px for rows and panels, 16px for dialogs.
- **Background:** widget surface; header strips one step up.
- **Shadow Strategy:** flat at rest (see Elevation); hover lifts with Elev 2.
- **Border:** 1px `--app-line-strong` for floating containers; none for
  in-flow cards in dark, a white card on fog in light.
- **Cover cards:** poster artwork carries the colour; titles and meta sit
  beneath in body/caption roles; watch progress is a thin capsule in
  `--app-progress-color`.

### Inputs / Fields

- **Style:** Material outlined fields at density −2, 10px corners, a fill
  slightly above the surrounding surface, the theme's outline roles at rest
  (app hairlines are too faint for a field boundary).
- **Focus:** the outline turns selection blue; the floated label uses the
  selection text colour; the caret is selection blue.
- **Error / Disabled:** Material error roles; hint text in the muted colour.
  Settings selects are 220px outlined with no floating label.
- **Compact field (the chosen text field; forms migrate to it):** `app-field` puts a 13px
  label above a 36px native input (14px text; 44px and 16px on a coarse
  pointer), with the hint or error 4px under it. No fill: the boundary is the
  muted colour at 78%, at least 3:1 on dialog, card and content surfaces in
  every preset; it turns the danger colour on error. Focus draws the app ring
  around the box. A `mat-select` inside it takes the same box.

### Navigation

- **Rail:** 60px, icon-only, localized tooltips and accessible names; Settings
  pinned to the footer.
- **Lists:** one-line labels with ellipsis; neutral hover; the selected item
  uses the shared selection recipe (below). Side lists and the active source
  use the softer `--app-list-selected-*` variant: a tint with no lift or glow,
  outlined in light.
- **Menus:** every `mat-menu` is the kit panel: 1px hairline, 10px corners,
  6px padding, 240–360px wide, 36px rows at 13px with 16px icons, max 480px
  tall. Single-choice menus show a leading check slot on every row; destructive
  rows sit last after a divider.
- **Segmented control:** a 32px track (2px padding, hairline, 10px) of 26px
  segments (8px corners); the selected segment takes a neutral raised fill.

### The Selection Recipe (signature)

The one selection language for nav items, active channels and the current EPG
card: background `linear-gradient(135deg, var(--app-selection-surface-strong),
var(--app-selection-surface))`, a 1px `--app-selection-border`, an outer
`--app-selection-glow`, `translateY(-1px)` lift for list items, and text in
`--app-selection-text-color` at full opacity. No badges, side rails or second
selection system.

### Channel Row (signature)

`app-channel-list-item`: 68px (52px compact), 12px corners, `8px 10px 8px 12px`
padding, 12px gap, a 44×44 contained logo with a subtle inset, a one-line title,
a quieter programme line, and a three-column timeline (start, 6px pill progress,
end). Reuse it; never rebuild channel markup per provider.

### Progress Bar

A 6px full-pill track with a slight inset edge so remaining time stays visible;
the fill is the selection colour with a subtle sheen and restrained glow, never
neon. Over video it switches to the player's fixed `--pc-progress`.

### States

Empty, no-results, error and offline all render `app-state-view`: a 48px
(page) or 40px (panel) icon tile, a heading, one short line, at most two
actions with the accent first, a 160ms fade that reduced motion disables. No
illustration, glow or gradient. Spinners are 16, 24 or 40px only. First loads
use skeletons that reuse the real geometry mixins; reloads with content on
screen use a non-destructive indicator.

### Dialogs, Panels and Toasts

Dialogs: widget surface, 16px corners, hairline border, popover shadow;
dismiss first, primary last; always a `mat-dialog-title`. Floating panels: 12px,
an uppercase 12.5px caption header with an 18px icon, 28px ghost icon actions.
Toasts: bottom centre, 10px panel, 13px heading-colour text, success and error
expressed as a tinted hairline or tinted surface, never a coloured slab.

## Do's and Don'ts

### Do:

- **Do** start from the shared components (`@iptvnator/ui/components`,
  `ui/epg`, `ui/state`, `ui/dialog`, `portal/shared/ui`) and kit mixins before
  writing markup or CSS. Extend tokens first; duplicate styles last.
- **Do** express every colour, size, radius, shadow and z-index through the
  `--app-*` scales; literal values outside the scale files are counted by CI.
- **Do** verify every visible change in a light and a dark preset (and High
  Contrast for focus and borders), with hover, focus-visible, selected,
  disabled, loading, empty and error states.
- **Do** keep text at 4.5:1 and focus rings and field boundaries at 3:1 in
  every preset; use `--app-selection-text-color` on tints and
  `--app-selection-on-color` on solid fills.
- **Do** give keyboard users a 2px `--app-focus-ring` at a 2px offset (3px in
  High Contrast) and pointer users none.
- **Do** keep layouts flexible: `min-width: 0` text columns with ellipsis,
  `flex-shrink: 0` media and actions, container queries for component width.
- **Do** keep motion short and functional (150–200ms opacity or transform
  fades) and honour `prefers-reduced-motion`.
- **Do** use the heart for favourites and the star for ratings, from
  `APP_ICONS`, and only icon names that exist in the bundled Material Icons
  font.

### Don't:

- **Don't** add vertical side borders, left accent strips or any shadow or
  pseudo-element imitation of one, on rows, cards, EPG items or nav (a
  maintainer prohibition).
- **Don't** introduce a new accent, gradient text, neon glow, glassmorphism or
  decorative colour in app chrome; colour belongs to artwork and selection.
- **Don't** paint hover in the selection colour, or invent a second selection
  style (badges, rails, solid slabs).
- **Don't** use outlined buttons, circular icon buttons, Material ripples or a
  solid red destructive fill.
- **Don't** reuse a dark translucent fill unchanged in a light theme, or write
  hairlines as white `rgba()`.
- **Don't** add illustrations, glows or gradients to empty and error states,
  or a toast for a non-event.
- **Don't** shrink fonts to fit cramped rails; shorten the label. Never go
  below 11px or use weights outside 400/500/600/700.
- **Don't** round a scroller or clip an ancestor of composited effects; don't
  let a whole pane scroll when only its list should.
- **Don't** theme video or its overlays with app tokens, or apply
  `prefers-color-scheme` queries anywhere.
- **Don't** treat existing hard-coded EPG, layout or selection colours as
  precedent; they are migration debt.

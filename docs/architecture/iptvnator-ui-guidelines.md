# IPTVnator UI Guidelines

This document captures the current UI language used across IPTVnator, with emphasis on channel lists, EPG views, settings surfaces, and shared selection patterns.

Use it when changing existing views or introducing new list-based UI in the workspace, Xtream, or Stalker flows.

## Core Principles

1. Prefer shared components over duplicated markup.
   The canonical channel row is `app-channel-list-item`.
   Its main button takes its accessible name from visible channel and programme
   text; a name-only `aria-label` hides the programme metadata from that name.

2. Drive emphasis through selection state, not through constant decoration.
   Neutral rows should stay quiet. Only active or current items should pick up strong color.

3. Use the same selection language everywhere.
   Selected nav items, channels, and current EPG cards should feel like the same system.

4. Keep dark and light themes intentionally different.
   Dark theme can carry more density and tinted surfaces.
   Light theme should be flatter and cleaner, with white or near-white cards.

5. Scroll ownership must be explicit.
   Headers stay visible. Lists scroll. Do not let nested panes compete for scroll.
   The viewport and independent vertical page scrollers stop at their edges in
   standalone PWAs and the native Android TV shell. The web stylesheet sets
   `--app-overscroll-y` for those runtimes and applies it to the viewport.
   The lazy workspace stylesheet applies it to routed scroll panes. Browser
   tabs retain their normal behavior and horizontal rails still hand vertical
   gestures to the page.

6. Normal text, including metadata and selected labels, keeps at least 4.5:1
   contrast. Use `--app-muted-color` for secondary text and
   `--app-selection-text-color` on tinted selections; the selection accent
   remains the fill/progress role. Empty and source-drop states inherit the
   application font stack, including its multilingual fallback.

7. Workspace navigation stays compact and icon-only, with localized tooltips
   and accessible names. Selection uses surface tint and a full outline,
   without vertical accent strips or side-border imitations, including in
   EPG rows.

## Angular Material's Role

Decision of 2026-10-12. The repository has no ADR folder; decisions live in
the subsystem's document.

**Decision.**

- Angular Material stays as the behaviour and accessibility layer: dialog,
  menu, select (inside forms only), form field and input, snack-bar, tooltip,
  slide-toggle, checkbox, progress and icon.
- The look comes from the IPTVnator design kit, applied through
  `mat.*-overrides()` on the `--app-*` tokens in one place: the shared
  partials under `libs/ui/styles/` (the control mixins live in
  `_app-controls.scss`), not per-component `::ng-deep`.
- A kit component that Material lacks is built on CDK primitives (overlay,
  a11y key managers), as the playlist switcher popover is.
- A plain action button may become a native `<button>` with the kit mixins.
- An action is a button in one of the kit roles, also when it only opens
  another form. Text in the accent colour that underlines on hover is a link
  and leads to a page or a website. The snack-bar action is the exception.
- No wholesale replacement of Material. Re-evaluate Angular's headless
  `@angular/aria` (developer preview as of v21; not installed) for menu,
  listbox and combobox once it is stable.

**Why** (production build, `renderer.initialBytes` 1,597,763 bytes):

- Material's JavaScript is about 203 KB (12.7% of the initial bytes) and the
  CDK's about 126 KB (7.9%). Any replacement keeps the CDK, and the CDK is
  where the behaviour lives.
- In the global CSS the `--mat-*` tokens are 96 KB raw but about 11 KB
  gzipped, and Material's own rules are 9 KB. 23.6 KB of the tokens belong to
  17 components the app never imports, because `mat.all-component-themes`
  emits every component.
- The startup cost came from a few eager imports (the form-field defaults
  token in `app.config.ts`, the startup, update and EPG-progress components,
  the confirm-dialog service), not from Material itself. Those are gone (see
  Material off the startup path below): `renderer.initialBytes` went from
  1,597,763 to 1,345,807 with Material still in place.
- Rewriting dialog focus trapping, menu keyboard handling, select listboxes
  and snack-bar live regions would cost months and accessibility risk for no
  visible gain.

**Consequences.**

- Material upgrades can change behaviour. Seen in v22: the menu panel has no
  max-height (the kit panel adds one); a submenu is offset by the parent's
  first direct `mat-menu-item`, so a trigger that follows `role="group"` rows
  is wrapped in `<div role="none">`; overlay panes are `position: static`
  inside the bounding box.
- Keep E2E coverage on menus and dialogs.

## Canonical References

- Channel row:
  `libs/ui/components/src/lib/channel-list-container/channel-list-item/channel-list-item.component.html`
- Channel row styles:
  `libs/ui/components/src/lib/channel-list-container/channel-list-item/channel-list-item.component.scss`
- Shared EPG timeline:
  `libs/ui/epg/src/lib/epg-timeline/epg-timeline.component.html`
- Shared EPG timeline styles:
  `libs/ui/epg/src/lib/epg-timeline/epg-timeline.component.scss`
- Shared EPG list:
  `libs/ui/epg/src/lib/epg-list-view/epg-list-view.component.ts`
- Shared EPG list styles:
  `libs/ui/epg/src/lib/epg-list-view/epg-list-view.component.scss`
- Shared list selection style:
  `libs/ui/styles/_nav-list.scss`
- Dialog shell and size presets (`ui-dialog`, `@iptvnator/ui/dialog`):
  `libs/ui/dialog/src/lib/dialog-shell/`
- Empty, no-results, error and offline states and the spinner scale
  (`ui-state`, `@iptvnator/ui/state`): `libs/ui/state/src/lib/`
- Source row (Sources page and playlist switcher):
  `libs/playlist/shared/ui/src/lib/source-row/source-row.component.html`
- UI-kit buttons, menus, segmented control and floating panels:
  `libs/ui/styles/_app-controls.scss`
- Side lists (title, group labels, single-choice rows):
  `libs/ui/styles/_side-list.scss`
- Theme tokens:
  `apps/web/src/m3-theme.scss`
- Settings surfaces:
  `libs/workspace/settings/feature/src/lib/settings.component.scss`
- Detail view shell styles:
  `libs/ui/styles/_detail-view.scss`
- Downloads workspace (header, queue rows, ready cards, status tags):
  `libs/portal/downloads/feature/src/lib/`, contract in the Downloads section

## Shared Tokens

These tokens are the base for interactive emphasis:

- `--app-selection-color`
- `--app-selection-on-color`
- `--app-selection-surface`
- `--app-selection-surface-strong`
- `--app-selection-border`
- `--app-selection-glow`

Use the app's own surface tokens for neutral surfaces (defined for both themes
in `apps/web/src/m3-theme.scss`):

- `--app-shell-bg` / `--app-rail-bg` / `--app-header-bg` / `--app-content-bg`
- `--app-widget-bg` / `--app-widget-header-bg` — panels and popovers
- `--app-card-hover-bg` — raised or hovered rows
- `--app-focus-ring` — the keyboard focus ring (see Keyboard Focus)
- `--app-widget-border` / `--app-rail-border` — hairlines
- `--app-on-surface` — primary text
- `--app-eyebrow-color` — secondary/muted text
- `--app-muted-on-tint-color` — muted text on a tint: a selected or hovered
  row, a count badge, a neutral pill. `--app-muted-color` is fitted to plain
  surfaces and falls under 4.5:1 there. It sits halfway between the muted and
  heading colours; `_editor-themes.scss` fits it per palette
  (`muted-on-tint`) where that mix is not enough
- `--app-status-*` — status hues (see Scales)
- `--app-list-selected-bg` / `--app-list-selected-fg` /
  `--app-list-selected-outline` — the chosen row of a side list and the
  active source's row on Sources and in the switcher (see Selection Pattern)
- `--app-line-strong` — popover and menu borders, a step above
  `--app-widget-header-border`
- `--app-danger-text` / `--app-danger-surface` — a failing source's tag,
  destructive menu items and `.app-destructive-button`;
  `--app-neutral-tag-surface` for a neutral tag
- `--app-font-mono` — URLs and keyboard hints (JetBrains Mono, 400/500)
- `--app-popover-shadow` / `--app-popover-backdrop` — the switcher popover

Angular Material mixins and Material-component overrides may use the tokens
owned by that component. Outside a Material-owned component, prefer the
app-owned tokens above.

Both themes are built with the legacy `mat.define-theme` config, whose
component mixins never declare the `--mat-sys-*` system variables. The theme
therefore adds the `mat.system-level-*` mixins for the light (`html`) and dark
(`.dark-theme`) contexts, and `apps/electron-backend-e2e/src/theme-tokens.e2e.ts`
asserts they resolve in both. Use a `--mat-sys-*` token for Material-derived
roles that have no app token (error, outline, surface containers); keep app
chrome on `--app-*`.

Set Material component tokens through the component's `mat.*-overrides()`
mixin: it rejects unknown names at build time, where a hand-written `--mat-*`
declaration with a typo fails silently. Material 22 reads only `--mat-*`
tokens, so the retired `--mdc-*` names compile but do nothing;
`pnpm run styles:material-tokens:validate` (CI) rejects them. A stylesheet that
a spec loads as raw CSS cannot use Sass modules; it declares the `--mat-*`
token directly and says why.

Change what a Material button draws (label colour, padding) through its
tokens, not plain properties on its host. Material's own rules, such as
`.mat-mdc-button:not(:disabled)` for the colour, match a component's
`.class[_ngcontent-…]` selector in specificity, so the stylesheet added last
wins. Angular removes a component's stylesheet with its last instance and
appends it again with the next one, so that order changes with navigation.
`catalog-sort-menus.e2e.ts` moves each sheet last and checks that the Refine
picker and the rating chip keep their look.

### Material off the startup path

`renderer.initialBytes` ([performance journeys](performance-journeys.md#rendererinitialbytes))
counts every module an eager file imports, and the bundler keeps a module in
one chunk, so one import of one export carries the whole module. No Material
module is in the initial bundle; of the CDK only the overlay stays, because
`app.config.ts` provides `FullscreenOverlayContainer` and that token lives
in the overlay chunk. Everything else is lazy by these rules:

- **Form-field defaults.** A component that renders `<mat-form-field>`
  adds `providers: [provideFormFieldDefaults()]`
  (`@iptvnator/ui/components/form-field-defaults`); the token is never
  provided at the root, where its import alone put the 54 KB form-field
  chunk on the initial path. `pnpm run ui:form-field-defaults:validate` (CI)
  requires the provider on every such component and allows the token
  nowhere else; see the Dialogs and forms notes below.
- **Dialogs from services created with the app.** A root service that opens a
  dialog resolves `MatDialog` through `LazyMatDialog`
  (`@iptvnator/ui/components/lazy-dialog`) and imports the dialog component
  on demand, as `DialogService`, the player service, the parental lock prompt
  and the workspace shell actions do; `openConfirmDialog` returns a promise
  that settles once the dialog is open. A component in a lazy chunk injects
  `MatDialog` directly.
- **Toasts.** Every toast goes through `NotificationService`
  (`@iptvnator/services/notifications`), which any root service or lazy
  component may inject. It resolves the snack-bar through `LazySnackBar`
  (`@iptvnator/services/lazy-snack-bar`) on the first toast:
  `snack-bar.mjs` statically imports Material's button, the icon button
  chunk, ripple and the CDK a11y module, so one eager `MatSnackBar`
  injection put about 110 KB on the initial path. A failed chunk load is
  logged without the message. `pnpm run ui:notifications:validate` (CI)
  reports a `MatSnackBar` or `LazySnackBar` import, or a snack-bar `open`,
  outside the service; the initial-bytes ratchet fails on a new eager
  importer.
- **Panels the shell mounts on every launch.** The EPG progress panel and the
  update notification are an eager host with `@defer (when visible)` around
  the view that imports Material; the startup status draws its spinner as
  static markup copied from `mat-spinner` and renders its Retry button in
  `@defer (on immediate)` inside the failure branch, with a native button
  as the placeholder and the error view so a retry never waits for the
  chunk. A new always-mounted component follows the same split.
- **Theme scope.** `m3-theme.scss` themes only the components in its
  `$material-components` list, through `meta.apply` for both the light theme
  and the dark colours. Add an entry with a new `@angular/material/<entry>`
  import and remove it with the last one;
  `pnpm run styles:material-theme-scope:validate` (CI) checks both directions
  (`core` always stays, `button` brings `icon-button`; `fab` is listed only
  while a runtime template renders `mat-fab` or `mat-mini-fab`, since the
  button import carries the directives either way and the fab tokens alone
  are about 6 KB).
- **Scripted scrolls.** Browsers glide a `behavior: 'smooth'` scroll even
  under `prefers-reduced-motion`. Pass `smoothScrollBehavior()` from
  `@iptvnator/ui/motion` instead; it answers `'auto'` (a jump) there, and
  ESLint rejects a literal `'smooth'` in production code. The same library
  has `prefersReducedMotion()` for other scripted motion. The EPG timeline's
  scroll controller is the one exemption left.
- **No animations module.** Nothing declares an Angular animation trigger and
  Material 22 animates with CSS, deciding from `prefers-reduced-motion` itself,
  so `app.config.ts` does not call `provideAnimations()`; the Electron
  `material-motion.e2e.ts` checks that dialogs, selects, menus, snack-bars and
  tooltips still animate in and out and stop under reduced motion. One side
  effect of the module is gone with it: its renderer deferred every DOM
  removal to the end of the change-detection tick, so a destroy hook still
  saw its view attached. Without it Angular detaches the view first, where
  `scrollTop` reads 0 and Chromium has already fired a `focusout` with no
  related target for the focused control. A destroy hook therefore never
  reads geometry or focus from its own view: the catalog list tracks the
  grid offset from scroll events, and the player settings panel decides
  "focus was inside" in a microtask after such a `focusout`, which the close
  destroys the panel before. Both have specs that detach the view first.

The app mode is the exclusive `.dark-theme` or `.light-theme` class that
`SettingsService` puts on `<body>`. Its `data-app-theme` attribute identifies
the resolved palette: `light`, `dark`, `cream`, `mocha`, `night-owl`,
`black-oled`, or `high-contrast`. Cream uses light mode; Mocha, Night Owl,
Black OLED and High Contrast use dark mode. A "System" choice resolves the OS
preference there and nowhere else, to the user's light-mode and dark-mode presets
(Light and Dark unless changed). Component styles never use a
`prefers-color-scheme` query, which follows the OS: with the app set to dark
on a light OS it paints light colours
into the dark theme. Read `--app-*` tokens, which switch with the class, or
use `:host-context(.dark-theme)` for a rule that only one theme needs. The
class is on `<body>`, not the root, so `:root:not(.dark-theme)` always
matches. On a surface, a hairline or thin fill written as white `rgba()`
vanishes on light backgrounds: mix `--app-on-surface` at the same alpha, and
use `--app-widget-bg` for a card. Every `var(--name)` read needs a
declaration somewhere, or it silently falls back;
`pnpm run styles:theme-references:validate` (CI) rejects both undeclared
reads and colour-scheme queries.

Existing hard-coded layout and selection colors are migration debt, not
patterns to copy.

Do not hardcode unrelated accent colors for selected state when these tokens already exist.

## Player And EPG Theme Boundaries

The inline player's app-chrome header uses ghost Copy and secondary Close
roles; its Sources popover trigger requests `variant="secondary"` from the
shared chip. Recovery actions on app surfaces use kit roles: secondary for
ordinary actions, accent for a standalone empty-state primary.
Diagnostic utility actions keep an opaque, readable foreground on the fixed
dark video scrim, independent of the app theme.

The native-view Embedded MPV dock is app chrome: its solid widget background,
text, separators, sliders and interaction states resolve app tokens together.
Material icon buttons override their component tokens, including disabled
icons. The dock must never pair a dark fallback surface with inherited light
app text. Loader/stall and transient feedback overlays own a light foreground
and dark scrim because they cover video. Video viewports remain black in both
themes and fullscreen; frame-copy and built-in shared controls keep their
light-on-dark overlay palette — the fixed `--pc-*` token set of the shared
dock (accent blue, cyan, violet, the `--pc-live` / `--pc-danger` reds and a
light text ramp), never the app theme. The overlay styles in
`player-controls/` never read a `--mat-sys-*` token, and their keyboard focus
is a 2px `--pc-text` outline rather than Material's theme-coloured focus layer
(`player-controls-keyboard.e2e.ts` checks it in both themes).

EPG timeline, list, empty states and programme details use the library-local
`libs/ui/epg/src/lib/_epg-theme.scss` palette, based on app surfaces, separators,
selection and live accents. Text pairs with the actual surface in both themes;
current/playing titles must not force white onto a light selection tint.
Past programme text remains readable without reducing opacity on the whole
card. List loading shimmer uses translucent primary text stops so placeholders
remain visible on either theme’s content surface. Theme changes resolve through
CSS on the mounted components immediately.

Electron E2E measures app-panel foreground/background contrast (including
translucency, ancestor opacity and the timeline’s sibling progress fill),
surface brightness and control geometry.
Shared overlay icons are separately rasterized over a white test frame to
include gradient scrims and Material hover/focus layers in their contrast check.
Synthetic media is used for visual artifacts. Native-view video is composited
outside Chromium screenshots, so playback is also verified from session
position; a black screenshot viewport alone is not proof of failed decoding.

## Selection Pattern

A chosen row has one look everywhere: the soft tint of
`--app-list-selected-bg`, outlined with `--app-list-selected-outline` in
light theme, with no gradient, no glow and no lift. A ring means keyboard
focus and nothing else, so a chosen row must not carry one in dark theme.

- `.nav-item.selected` / `.nav-item.active` (`_nav-list.scss`) and
  `.channel-list-item.active`: text in `--app-selection-text-color`.
  Selected channel programme titles, times and no-programme copy keep full
  opacity; fading this foreground again fails contrast in both themes.
- Side lists (`_side-list.scss`), the Settings navigation and the active
  source's row: text in `--app-list-selected-fg`, the heading colour in
  light theme and the selection colour in dark.

The current programme on the EPG timeline (`.epg-item.current-program`)
is not a chosen row and keeps its gradient, border and glow:

- Background:
  `linear-gradient(135deg, var(--app-selection-surface-strong), var(--app-selection-surface))`
- Border:
  `var(--app-selection-border)`
- Glow:
  outer shadow using `var(--app-selection-glow)`

Use `var(--app-selection-on-color)` when text or an icon sits directly on a
solid `var(--app-selection-color)` fill.

Text in the accent on a tint of that accent (episode chips, "Current" source badges,
selected filter chips) uses `--app-selection-text-color`, never
`--app-selection-color`, which falls to 2.7:1 there. Do not stack a second
selection tint under text: a count badge in a selected row takes an inset
`--app-content-bg` fill instead (`_nav-list.scss`).

Do not add extra badges, left rails, or second selection systems unless there is a strong reason.

Browser tabs use standard text selection. Electron, the Android TV shell,
and PWA windows in standalone display mode suppress general text selection.
Text fields and explicitly copyable values remain selectable.

## Single-Choice Menus And Status Chips

Catalog headers keep the category title/count on the left and the active
refinement chips plus Refine on the right in one row when their content pane
is wider than 640 px. At 640 px and below, the controls take a second row.
Use the pane's container width, not the application window width; long category
titles shrink with ellipsis instead of moving controls into an otherwise empty
second row. Sort chips retain their short localized labels.

Every `mat-menu` gets the kit panel from one global rule in `styles.scss`
(`menu-panel` in `libs/ui/styles/_app-controls.scss`): a bordered 10px panel
with 6px padding, 240–360px wide, 36px rows at 13px with 16px icons, the
checked row on the list-selection tokens, and at most 480px tall (less in a
short window), so a long list scrolls inside the panel. A destructive row
carries `app-menu-item--danger` and sits after a `<mat-divider>`; a shortcut
hint is a trailing `kbd.app-menu-item__kbd`. The panel renders in the overlay
container, outside every component view, so a component neither copies the
mixin nor styles its own panel; a section caption inside a menu uses the
kit's 11px uppercase label, as the catalog refine menu does.

A menu that belongs to one filter or sort button may name itself and point at
that button: `class="app-menu--anchored"` on the `mat-menu` adds the pointer,
and an `app-menu__title` inside a labelled `role="group"` is its caption. In
such a menu `menuitemcheckbox` rows keep a plain background; the checkbox
carries the state. Its rows sit in an `app-menu__list`, the only part that
scrolls; an `app-menu__header` around the caption may hold one
`app-menu__action` for the whole list, such as Select all. The Library page is
the reference. A menu of a rail button adds `app-menu--beside` with
`overlapTrigger` and `yPosition="above"`: it opens to the side of the button
and the pointer sits on that side (the profile switcher).

A `mat-menu` that picks one value, such as a sort order, a rating threshold,
a season or a guide scope, uses `appMenuItemRadio` and
`appMenuItemRadioCheck` from `@iptvnator/ui/components`:

```html
<button mat-menu-item [appMenuItemRadio]="mode() === option.mode">
    <mat-icon appMenuItemRadioCheck>check</mat-icon>
    <mat-icon>{{ option.icon }}</mat-icon>
    <span>{{ option.labelKey | translate }}</span>
</button>
```

- The row becomes a `menuitemradio` whose `aria-checked` follows the bound
  state, so E2E tests select it with `getByRole('menuitemradio')`.
- Every row renders the check slot as its first icon. Only the checked row
  shows it. Material projects every `<mat-icon>` of a menu item, and of a
  `mat-button`, ahead of the label. A check rendered only on the chosen row
  therefore shifted that row's label. In a button, put a trailing icon after
  the label with `iconPositionEnd`.
- A semantic icon, if any, comes after the check slot.
- `@iptvnator/ui/epg` sits below `@iptvnator/ui/components` in the
  dependency graph, so the guide toolbar's scope menu spells the same markup
  out: `role="menuitemradio"` on the item, `aria-checked`, and an
  `app-menu-item-radio-check` icon hidden while unchecked.
- A menu with several groups, such as the catalog refine menu, wraps each
  group in `role="group"`. The group is named by its section title, and
  `role="separator"` sits between groups.
- Keep a menu of actions or groups short enough to open whole below its
  trigger in a 600px-tall window. The kit panel caps every menu at 480px
  (less in a short window) and scrolls past that, which suits a long list
  of peers such as seasons or guide scopes, but a scrolled-off action is
  easy to miss. Move a secondary group into a submenu whose row shows the
  active value, as the refine menu does with its rating thresholds.
- Material offsets a submenu by the `offsetTop` of the parent menu's first
  direct `mat-menu-item`. When the earlier rows sit inside a `role="group"`,
  that first direct item is the submenu trigger itself, and the submenu
  opens off screen. Wrap such a trigger in `<div role="none">`.

A chip that shows the active state next to its menu trigger, such as the
catalog sort chip, shows its icon and a short value at every width, for
example "Newest" or "9.0+". Do not swap between a full and a compact label
with container queries: long translations still cut off the full label.

Screen readers must still get the full text, such as "Sort: Date Added
(Latest First)":

- A chip that is a button carries it in `aria-label`.
- A plain `div` chip cannot be named, and screen readers may ignore its
  `aria-label`. Put the full text in a `.visually-hidden` span and mark the
  short label `aria-hidden="true"`.

## Detail Views

VOD and series detail screens share `app-portal-detail-shell` and
`app-content-hero` (`libs/ui/components`). The hero orders its column as
kind label ("Movie · playlist") → title → chips → description (three lines,
"More") → resume bar → action row → credits, with the poster bottom-aligned
on the left and the backdrop filling the hero behind a two-layer scrim built
from `--app-content-bg`. The hero keeps `min(520px, 60vh)` of stage for a
16:9 backdrop. Below the phone width a title with a real backdrop shows it
as a 4:3 band of its own above the title (`--hero-art-height`, the title starts
over its fading lower part) and the kind label is hidden, so the title,
chips, description and the action row stay on the first screen. The primary
action takes the width the icon actions leave in that row. With TMDB on, the
title's logo (`logoUrl`, from the details payload's `images.logos`) is drawn
above the text title in the dark themes only: logos are light lettering made
for dark artwork. The text title stays as a smaller caption under it, because
the logo may be lettered in another language, and a logo that fails to load
is removed. The shell gives it a 140px `--hero-tail` and pulls the first
section up over it, so the artwork continues under that section's heading and
the vertical scrim ends on the exact page surface there, never as a band at
the hero's edge. Without one, or when the provider sends the poster as the
backdrop, the hero is compact (`hero--compact`, sized by its content) over
the blurred poster. The layout is decided once per title, so a backdrop that
TMDB enrichment adds a moment later fills the compact hero instead of
growing it. The pane is a size container (`detail`); the poster hides below
760px of pane width.

An Xtream movie's chips end their facts with the resolution and codec
("4K · HEVC"). They come from the pixel sizes in `get_vod_info`, never from a
title or category, and describe the copy the primary button starts: a pinned
copy's stated facts, or no chip while they are unknown. A codec without a
resolution is not shown (`streamQualityLabel` in `@iptvnator/portal/shared/util`).

The detail shell owns vertical scrolling and follows the app's overscroll
policy so dragging past the content cannot expose a gap beneath the workspace
header in standalone apps.

Cast and crew cards share a fixed width. Names and roles wrap in full, with
breaks inside words only when a word is too wide for the card.

The pieces are shared and provider-neutral (`libs/ui/components/src/lib/detail-ui/`):
`app-meta-chip` (pill; `rating` and `status` variants; facets as projected
`.meta-chip__facet` buttons), `app-detail-action-button` (the light primary
with a two-line label, or the ghost `secondary` text button),
`app-detail-icon-button` (44px ghost with tooltip and `aria-label`),
`app-vod-more-menu` (the "…" dropdown: right-aligned, flips upward, arrow
keys, Escape), `app-detail-credits`
("Starring" + three names + "and more", "Director"), `app-cast-crew-row`,
`app-detail-rail`/`app-similar-rail` (hidden scrollbar, prev/next arrows,
title + year) and `TrailerDialogService`. The dashboard hero reuses the same
light primary (`light-primary-button` in `libs/ui/styles/_detail-view-actions.scss`)
and chip, and the same kind of tail: its artwork runs 160px under the first
rail, whose heading keeps a trace of it, and reaches the page colour before
that rail's cards (their scroll-edge fades are drawn in the page colour), with
no tail in the narrow layout. Series titles drop their season marker (`splitSeasonSuffix`) into a
"Season N" chip. Rows a provider cannot serve are left out of the menu, never
disabled. The More overlay prefers the trigger's right edge and flips upward;
when neither position fits, CDK pushes it inside the viewport with a 12px
margin. The panel keeps its height cap and scrolls its rows; Home/End and
arrow keys reveal the focused row, and Escape returns focus to the trigger.
`detail-more-menu.e2e.ts` checks short-window geometry, both themes and real
pointer handoffs for movie and series menus, including after scrolling.
The page-level Sass mixin (`libs/ui/styles/_detail-view.scss`)
only carries the page shell, meta items and the episodes section.

On phones, Trailer uses an icon with its accessible label. Compact horizontal
spacing leaves room for five 44px-tall controls at 375px, including with a
classic scrollbar. The action row can wrap when it needs more space.

With `detailTrailerBackdrop` on (Settings → Playback → "Play trailers in
details background", default off) the hosts hand the trailer embed URL to the
shell and `app-hero-trailer-backdrop` plays it muted and looping under the
scrim after three idle seconds, with a 32px mute toggle in the corner. It
never starts under `prefers-reduced-motion` or with `saveData`, and stops
while the hero is off screen or the window is unfocused.

## Back Navigation

Page-level Back lives only in the workspace header's leading slot (see
[Header Back](./workspace-shell.md#header-back)). A routed page, or the shell
it renders in, registers it with `registerWorkspaceBack()` instead of drawing
an arrow, so Back keeps one position and one look on every page and never
floats over a scroll owner. A page whose Back is history Back calls
`WorkspaceBackNavigationService.back()` with its parent route rather than
`Location.back()`, so Back still leads somewhere when the page opened the
session. Without a registration the header falls back to
browser history while an in-app previous page exists, and shows nothing
otherwise. An arrow that returns within a menu, dialog or player panel is not
page navigation and stays in that surface; an error state may repeat the
header's Back as a labelled recovery button beside its other actions.

## Electron Drag Regions

Every interactive descendant of a drag region—including buttons, links,
inputs, overlays, and resize handles—requires `app-region: no-drag`. The shared
directive-generated `.resize-handle` sets this centrally in `resizable.scss`.
The shared live-layout sidebar reserves 8 px at its right edge so the inward
half of the 12 px resize handle cannot cover the channel scrollbar.
The outer sidebar owns the single pane divider; nested channel lists add no
edge border. The header background and bottom separator extend across the
resize gutter, while its controls keep their inset. Narrow layouts remove
the gutter together with the resize handle.

## Resizable Sidebar Widths

Workspace context panels and Favorites share one `sidebar-width` key (its
legacy aliases map onto it) but have different limits. `ResizableDirective`
renders the stored width clamped to the host's own limits and never writes
that clamped value back: only a drag that changes the width persists, so a
narrow sidebar such as Settings cannot shrink the width a wider one saved.

In Global Favorites Live TV, the folder and channel rails have separate
width preferences. A narrower viewport caps the rendered widths without
changing the saved values.

A drag starts from the host's computed CSS `width`, the box that `style.width`
sizes, not from `offsetWidth`. Hosts may be `content-box` (the workspace
context panels and the Favorites sidebar) or `border-box` (live-layout and
groups rails); starting from the border box widened a padded `content-box`
host by its padding and border on the first move.

## Headings And Landmarks

Screen reader users move by headings and landmarks, so every screen offers the
same outline (UI-45):

- Exactly one `<h1>` names the current screen: the Settings section title,
  `.category-title` in catalogs and live lists, `.collection-title` in
  Favorites and Recently viewed, the item's title on a detail page. Promote
  the visible title; the tag never sets the size, so give the title its own
  type, weight and margin.
- A visible `<h1>` has one of two sizes. A page with a panel header (catalogs,
  live lists, Favorites, Recently viewed, Downloads) uses
  `standard-panel-title` (`--app-text-lg`). A page that owns its whole area
  (Sources, Settings, Search, Discover, Recently added) uses
  `--app-text-2xl`, weight 600, line height 1.2, letter spacing `-0.02em`.
  Display sizes are for empty and standby screens, not for page titles.
- A `.visually-hidden` `<h1>` is for a screen with no visible title only: the
  dashboard, a live page whose title is folded into the category dropdown or
  whose panel is hidden, the open programme guide, a list still loading.
- Where a detail opens beside or over its list, the list's title steps down or
  leaves. The M3U channel list takes `pageHeading`, which the player turns off
  while a movie's detail is open. In a detail's watch state the hero is hidden
  and the inline player's title is the `<h1>`.
- Levels never skip on the way down. Panel titles ("Movie categories",
  "Settings") and section headers are `<h2>`, episodes `<h3>`.
- Repeated items are not headings: settings row titles and cover-card titles
  are styled blocks. A card is a button, and a button's content has no
  structure of its own.
- Every `nav` and `aside` has its own translated `aria-label`. The rail's link
  groups take a required `label`; the context panel takes `panelLabel`, the
  same text as the drawer button that opens it. The shell owns the only
  `<main>`.

`page-headings.e2e.ts` (Electron) walks the M3U, Xtream, Stalker, collection
and Settings screens, counts the main headings and runs axe's
`page-has-heading-one`, `heading-order` and `landmark-unique`. Add a new route
to it.

## Keyboard Focus

- **Always a ring for the keyboard, none for the pointer.**
  `apps/web/src/styles.scss` removes the outline only under
  `:focus:not(:focus-visible)` and draws a fallback ring on every other
  `:focus-visible` element: 2px of `--app-focus-ring` at a 2px offset, from
  `focus-ring-declarations` in `libs/ui/styles/_focus-ring.scss`. Both rules
  sit in `:where()`, so any component rule that styles focus wins. Never
  bring back a global `outline: none`: `pnpm run styles:focus-visible:validate`
  (CI) rejects one on an unscoped selector, and a missing fallback.
- **Token.** `--app-focus-ring` is declared per theme in `m3-theme.scss`,
  deeper than the selection blue in light, so it keeps 3:1 on every app
  surface and selection tint; `apps/web/src/m3-theme.spec.ts` measures it.
- **A ring of your own.** A component that needs the ring elsewhere or at
  another offset includes the mixin (`$offset`); a stylesheet a spec loads
  as raw CSS uses `var(--app-focus-ring)`. The colour is always the token,
  for every focus indicator: `tools/nx/check-focus-ring-colour.mjs`, part of
  the same validate script, reads a focus rule's outline, its unblurred ring
  or line shadows and its border colours, and rejects any colour other than
  the token (also inside `color-mix()`), the player's `--pc-*` palette or a
  neutral boundary, except the few exceptions it lists with their reasons. Draw it on
  the element that owns `overflow: hidden` (the cards' `card-focus-ring`),
  or inside the element (a negative offset) when a clipping parent would cut
  it. When an ancestor or a box shadow draws the ring, set `outline: none` on
  the focused element so it never shows two. Never use `outline` as a
  decorative border on something focusable: any outline outranks the
  fallback, so the element loses its ring (use `border` or a spread
  `box-shadow`, as the selected season tab does).
- Shared navigation rows draw the keyboard ring inside their edge, over
  the light theme's selection outline when selected. Lists keep 2px of top
  inset; group lists retain that inset too. Selection tint and `aria-current` remain when focus moves away.
- **Removing the outline.** A component rule that sets `outline: none` also
  outranks the fallback, so it must show focus another way: a search field's
  wrapper takes a token border on `:focus-within`, optionally with a soft
  token halo (the command palette underlines its row instead), a ring drawn
  on another element, or a highlight on an item inside an arrow-key
  composite.
- **Material.** Buttons, switches, button toggles and checkboxes take the
  ring over their 12% focus state layer (global rules in `styles.scss`).
  Menu items and select options keep Material's highlight, since arrow keys,
  not Tab, move within them.
- **Over video** the ring is the player's text colour, not the theme's:
  the player controls, vendor chrome, the fullscreen channel and episode
  panels and the Up Next rail include `focus-ring-token` from
  `_player-palette.scss`.
- **Check.** `keyboard-focus-ring.e2e.ts` (Electron) tabs through the detail
  actions and season tabs, a catalog grid with its refinement chips, the
  Sources list, the live EPG list, Settings and the command palette in both
  themes. Each stop must draw exactly one ring in the token's colour, uncut
  by an ancestor's `overflow: hidden`, at 3:1 where it sits on a flat
  colour, and a click must draw none.
  It also checks that the detail page stays ringless when seeking after a
  click, including a click on the already focused page. Tabbing back to the
  page shows its focus ring.

Catalog result counts use an atomic `status` region so search/filter changes
are announced without moving focus from the search field. Opening a catalog
card saves its identity in that list's history entry. Returning from details
restores the card after scroll restoration, or the workspace main landmark
if the card disappeared; an active input or dialog keeps focus.
Catalog scroll restoration uses `GridListComponent.restoreScrollPosition()` so
the TV window is rendered before the synchronous card-focus lookup.

Shared season tabs have one Tab stop, wrapping Left/Right navigation
(following text direction), Home/End, and an associated episode `tabpanel`.
The dropdown variant keeps Material menu keyboard behavior. Detail and
fullscreen instances own distinct tab/panel IDs.

Search fields with custom Enter, Escape or arrow handlers use
`ImeInputDirective` from `@iptvnator/ui/components`. Composing Enter commits
the text and Escape and arrows drive the candidate list. The field also
accepts legacy Safari's `keyCode` 229 after receiving `compositionend`. A
50 ms timer closes the window once the event loop can run it. Keyup and
blur also close it. Ordinary Android Enter still submits.
Handlers leave the default behavior enabled on composition keys and can
stop those keys from reaching the surrounding overlay. Other shortcuts such
as F11 still reach the shell. The workspace search, command palette, playlist
switcher and TMDB match search use the directive. Tests dispatch composition
and keyboard events. The TV client has its own `ime-guard.ts`.

## Keyboard Scrolling and Channel Focus

`ChannelScrollFocusDirective` belongs on the actual channel scroll owner,
including virtual viewports and nonvirtual Favorites/Recent/Stalker lists.
Pointer selection focuses that owner without moving its scroll position.
ArrowUp/Down, PageUp/Down, Home/End and Space retain native scrolling there;
scroll keys do not bubble into document-level player shortcuts. A row's main
button remains separate from favorite/info actions, supports native Enter and
Space activation, and retains keyboard focus on activation. Tab/Shift+Tab use
the normal DOM order; Safari's default keyboard preference skips buttons on
plain Tab, so there the row button is reached with Option+Tab (WebKit E2E
runs press it through `pressTab` in `apps/web-e2e/src/e2e-helpers.ts`).
Scrolling from a virtual row moves focus to its viewport
before CDK can recycle the row; asynchronous data updates preserve connected
focused controls. If the focused row is removed, focus moves to the next row
at the same index, the previous row at the end, or the empty scroll owner.
When filtering shifts a programme guide row, focus follows its programme
if it is still present, or the channel cell otherwise. During a schedule
refresh, keep the focused programme identity through errors until the row has
loaded successfully.
If its row moves during that refresh, reveal the row and defer DOM focus
until the programme is present or the refreshed schedule shows it is gone.
A destroyed pane falls back to its captured workspace main landmark. This
recovery never takes focus from another active control.
Xtream aligns a newly selected channel only when it is outside the viewport;
updates to the same selected ID never re-align it. A smooth scroll to an
already visible row would otherwise cancel an immediate keyboard scroll.

In portal Live TV, ArrowRight on the selected category enters the visible
`live-channels` region; ArrowLeft from that region or a channel's main button
returns to the selected category in `portal-categories`. These IDs identify the
single mounted main pane, not fullscreen or overlay lists. Navigation does not
select a channel or start playback. Modified shortcuts, input fields, menus,
dialogs, player controls and hidden/inert panes keep their own behavior.

## Channel List Item

The shared row should be reused instead of rebuilding channel markup per view.

Its right-click menu is `app-channel-context-menu` (`@iptvnator/ui/components`),
shared by the M3U views, the Xtream and Stalker live lists and the unified
favorites and recents. A host sets which rows apply (`showMapEpg`,
`showDetails`, `openInPlaylistName`, `showHide`, `showRemoveFromHistory`), handles their
outputs, and calls `open(event)` from the row's `contextMenuRequested`; the
rows keep one order and Remove from history is the danger row after a
divider.

### Current Reference Values

- Current minimum height:
  `68px`
- Horizontal gap:
  `12px`
- Padding:
  `8px 10px 8px 12px`
- Radius:
  `12px`
- Current logo shell:
  `44x44`, rounded, subtle inset treatment
- Compact variant:
  `52px` min height with slightly tighter padding

These values describe the current shared row, not a fixed-width contract. Keep
the row responsive: the text column uses `min-width: 0` and ellipsis, while
logos, drag affordances, and trailing actions use `flex-shrink: 0`. Prefer
minimum dimensions and flexible columns over fixed row widths.

### Content Layout

- Title is one line, medium-bold, slightly condensed
- Program title is a secondary line with lower emphasis
- `sourceLabel` names the row's source at the end of that line (at most 55%
  of it), or on its own where the row has no guide. Collections set it
  through `createSourceLabel`, which stays empty until the collection holds
  items of more than one source; `app-content-card` takes the same input
- Timeline uses three columns:
  start time, progress bar, end time
- A row at rest shows no action buttons. They lie over the end of the name
  line, inherit the row color and appear with the pointer or keyboard focus;
  only the name gives way, so the programme and its times never move. Without
  hover the menu button stays visible and the favorite toggle moves into the
  menu. A filled heart beside the name marks a favorite at rest, except in
  lists where every row is one (`showFavoriteMark`)
- The programme on air has no button of its own: the row's menu starts with
  "Show program details" and the favorite toggle. The row attaches both to the
  event that asks for the menu (`offerRowMenuActions`), so hosts only pass
  that event on to `app-channel-context-menu`

### Responsive Information Priority

- EPG-enabled, noncompact rows keep a fixed `68px` height that matches the
  virtual-scroll stride. EPG-disabled, compact rows use a matching fixed `52px`
  row and virtual-scroll size.
- At `310px` and below, hide the end time while keeping the start time and
  progress bar.
- At `270px` and below, hide the decorative logo while retaining program
  context and actions, and tighten horizontal padding to preserve the remaining
  content.
- At `220px` and below, hide the start time while keeping the progress bar.
- In EPG-preview rows, narrow width alone must not remove the channel name,
  program title or no-program placeholder, progress bar, drag affordance when
  applicable, or enabled actions.
- Radio consumers without EPG render the row as compact instead of showing a
  false no-program placeholder. Compact rows keep the logo at `270px`, then
  hide the logo at `220px`, and the actions too in a row without a menu.
- `isRadio` alone must not change row height inside a fixed-size mixed virtual
  list; the consumer's `showEpg` state and virtual-scroll item size own density.
- Loading skeletons mirror the same responsive hierarchy and row geometry.

### Logo Rules

- Show fallback icon only when no image is available or image loading fails
- Do not render placeholder and real logo at the same time
- Keep logos contained with `object-fit: contain`

## Cover Grids

Movie and series covers render in three surfaces: the catalog grid
(`app-grid-list`, `libs/portal/shared/ui/src/lib/components/grid-list/`), the favorites /
recent card (`app-content-card`, same lib) and the dashboard rails. All of
them size from the `--cover-grid-min-width` / `--cover-rail-width` /
`--cover-gap` tokens that `Settings.coverSize` writes onto `<html>` as
`data-cover-size` (`apps/web/src/_cover-size.scss`).

The catalog grid skips artwork fields that contain non-string provider values.
It tries the remaining artwork fields before showing the default poster or
channel placeholder.

### Caption

Under a poster the catalog grid shows the title, left aligned and 6 px below
the cover, and one muted line: the release year (`resolveGridYear`, only when
the item carries one the title does not repeat), the rating with its star and
the formats of a grouped movie ("4K · FHD"). The formats are cut first when the
cover is narrow. The line has one colour; the accent stays with selection. The
cover itself carries only progress, watched marks and, where the formats do not
account for every version, the version count. Channel cards (`logo` variant)
show no rating. A list may add one `caption` line under the title (Stalker New
titles: category and day), left aligned like the rest.

On the posters-only wall the corner badge of a grouped movie names its formats,
or the version count when they are not all known. Rating, formats and count join
the hover overlay, which covers that corner, so the badge fades while the
overlay is open. A visually hidden rating stays in the card's name.

On hover the picture grows to 1.05 and brightens inside its rounded frame
(`cover-hover` in `libs/ui/styles/_content-grid.scss`, catalog grids and
`app-content-card`). The card and its text stay still and gain no shadow, since
a card without padding would draw that edge along the text. Reduced motion keeps
the brightening only.

### Posters-only wall

`Settings.showCoverTitles` (Settings > Appearance, default on, only an explicit
`false` opts out — coerced like `webPlayerSharedControls`) removes the title
row under VOD and series covers so the grid shows more rows per screen.

- **Resolution.** `CoverTitlesService.postersOnly` (`libs/portal/shared/ui`)
  follows the saved preference on all devices. A tap on a touch screen
  opens the item, and the card retains its accessible title.
- **Scope.** Catalog grids (Xtream/Stalker VOD and series), unified
  favorites/recent grids and the portal favorites tab. Exempt, regardless of
  the setting: live channel grids (`type` `live`/`itv`/`radio` or the
  `logo` variant — logos are too often missing to identify a channel),
  search results and "recently added" rails (they answer by name; hosts
  pass `[allowPostersOnly]="false"` to `app-content-card`; `app-grid-list`
  and `app-unified-grid-tab` drop the wall themselves while their
  `searchTerm` input is non-blank, i.e. an in-section search is filtering
  the list), and
  the dashboard rails (their meta rows do not fit an overlay).
- **Reveal.** The title is a `.cover-title-overlay` inside the poster
  wrapper: bottom gradient scrim, two clamped left-aligned lines, 150 ms
  ease-out opacity, shown on `:hover` and `:focus-visible` of the card, none under
  `prefers-reduced-motion`. It is `aria-hidden`; the cover's `alt` carries
  the title instead. With titles shown the cover's `alt` is empty, and a
  catalog card never sets `aria-label`: its content names it.
- **Pinned caption.** When the item has no cover to identify it — no
  poster URL, or the image failed and the default poster / placeholder is
  showing — the overlay is pinned open (`--pinned`). Both components track
  failed URLs so the fallback branch re-renders instead of swapping `src`
  in place.
- **Layout hints.** The grid's `contain-intrinsic-size` drops from 270 px to
  222 px (bare 2/3 poster) under `.grid-list--posters-only`, and the skeleton
  hides its text lines so loading matches the cards it precedes.
- **Keyboard.** Both cards expose a `role="button"`, `tabindex="0"` surface
  labelled by the title, activated by Enter and Space (Space prevents the
  page scroll) and carrying a `:focus-visible` ring (`card-focus-ring`
  mixin in `libs/ui/styles/_content-grid.scss`). On `app-content-card` that
  surface is the inner `.content-card__activation` element, and the Remove
  control (labelled by `removeTooltip`) is a SIBLING positioned over the
  poster corner — an interactive control nested inside a `role="button"`
  is an invalid accessibility structure. Its ring is drawn on the OUTER
  `.content-card` via `:has(> .content-card__activation:focus-visible)`,
  because the card's `overflow: hidden` would clip an outline on the inner
  surface on every edge. Poster `alt` is the title, not a literal.

### Row windowing (TV shell)

Under the TV shell (`tv-shell` class on `<html>`, set by its `tv.js` before
the app boots) `app-grid-list` renders only the rows around its viewport plus
three overscan rows on each side (`grid-window.ts`). The grid's top and
bottom padding stand in for the rows left out, so the host keeps the full
grid's `scrollHeight`: the infinite-scroll near-end check, the store's
growing `visibleCount` and the saved `scrollTop` restore work unchanged. The
`@for` tracks the item identity (`id`, `stream_id`, `series_id`,
`xtream_id`, else the item's absolute position) so the focused card survives
a window shift and a consumer that re-maps its items. A held D-pad key
scrolls faster than a slow TV renders frames, so a capture `keydown` listener
re-reads the offset and renders the window synchronously before the remote
layer looks for the next row. Spacers assume one row height, so
`.grid-list--windowed` turns `content-visibility` off on the cards and
reserves both title lines. Outside the shell the grid renders every item with
`track $index`, unchanged. A hidden grid (`display: none` ancestor) has no
geometry and keeps its last window. Rows that re-enter the window re-create
their `<img>`: posters a provider serves as cacheable come from the disk
cache, while `no-store` artwork on a slow link shows blank for about the
request time when scrolling back.

## EPG Views

The shared timeline and list still contain local dark surfaces, blue selection
accents, and white foregrounds. These non-semantic hard-coded colors are
migration debt. New work should use app surface/selection/text tokens and must
not spread those local fallbacks. Semantic live, error, and status colors may
remain local when the meaning is explicit.

### Shared EPG Pane

- Header title stays sticky
- Program list is the only scrolling region
- Add bottom padding so the last program is not clipped
- Current program card uses the same selection treatment as selected channels

### Collapsible Live EPG

- M3U, Xtream, Stalker and the unified live tab bind one
  `app-live-epg-panel`. It renders the chosen timeline or list with the
  same inputs, outputs and toolbar action. Use `createLiveEpgPanelState()`
  for view mode, selected date and collapse state. See the
  [shared panel contract](m3u-playlist-module.md#epg-panel-timeline--list-views).
- Collapsed state is shared across M3U, Xtream, and Stalker with
  `live-epg-panel-state`; missing or invalid values restore to expanded.
- The collapsed panel is a slim current-program strip with a trailing progress
  line and an expand button. Date controls stay out of the collapsed strip.
- Do not render the collapsed strip for external MPV/VLC playback; those
  layouts keep the full EPG-only panel.
- Keep the EPG content mounted while collapsed so current-program state can
  continue updating.
- Narrow timeline titles containing Han, kana, Hangul or Bopomofo use native
  top-to-bottom vertical text without rotation. Other scripts retain the
  rotated presentation; choose by programme title, not interface locale.
  Mixed titles keep the browser's `text-orientation: mixed`, and wider cards
  retain horizontal text.
- The ribbon renders only the blocks, ticks and day dividers within half a
  viewport of the visible range (`TimelineWindowController` in
  `epg-timeline-window.controller.ts`); the track keeps the full schedule's
  width, so positions, the scrollbar and scroll-to-now are unchanged. A
  channel's full schedule is often a few hundred programmes, and rendering
  them all competed with the stream's first frame (J3 in
  [performance journeys](performance-journeys.md#j3-playback-start-playback-to-the-first-frame)).
  Tests and features must not assume an off-screen programme is in the DOM:
  scroll the ribbon to it first. Keyboard access must keep working: focusing
  a block scrolls it into view, which renders its neighbours before the next
  Tab (`epg-timeline-interaction.e2e.ts` walks past the rendered range both
  ways). The window also renders one programme past each edge: a long
  programme partly on screen at the edge does not scroll when focused, and
  its neighbour must already be in the DOM.

### EPG programme actions

A programme in the timeline (`.epg-timeline__block`), the list
(`app-epg-list-view-row`) and the guide grid (`.epg-guide-row__block`) is a
plain container with sibling controls, like a
[Sources row](#source-row-keyboard-access). Never give the container a
`role="button"`, a `tabindex` or Enter/Space handlers: Watch and Details would
sit inside a button.

- The main action is one real `<button>` (`.epg-timeline__block-main`,
  `.main`, `.epg-guide-row__card`) around the programme's text. Its native
  click bubbles to the container, whose click handler keeps the whole card
  usable with the pointer; Watch and Details stop propagation.
- The button takes its name from that text, so it contains the time and title
  on screen. Only blocks too small for text set an `aria-label`. The wide
  timeline block and the list row hide their description preview from the name
  (`aria-hidden`); Details has the full text.
- The container draws the button's focus ring through `:has()`, and the
  timeline shows Watch while one of the block's controls has keyboard focus.
  At rest Watch is transparent and out of the flow, never `display: none`,
  which Tab would skip. Starting catch-up removes a finished programme's
  Watch, so its focus moves to the main button first.
- A `narrow` timeline block has no room for Details, so it shows only while it
  has keyboard focus itself, over the title, with an inset ring. A `micro` block (under 30 px) has just the
  main button; zooming in brings the rest.
- A guide card answers Space like the grid's Enter: switch and close. Its
  click opens the programme dialog, and so does I.
- Space stays inside the EPG, with or without a modifier (a raw `keydown`
  checks `key === ' '`; `keydown.space` matches only a bare Space), because
  the embedded MPV shortcuts listen on the document and do not skip buttons.
- The panel's collapse toggle keeps the channel and programme in its name: the
  action's label sits on the arrow (`role="img"`), not on the button.

`epg-accessibility.e2e.ts` (Electron) runs axe's `nested-interactive` over all
three views and `label-content-name-mismatch` over the timeline and the list,
and operates a timeline programme from the keyboard.

### Collapsible Live Sidebar

- Live-TV panels fold from the outside in, in three nested levels owned by
  `LiveSidebarState` (`@iptvnator/portal/shared/util`):
    1. `expanded` — categories rail + channels rail + player.
    2. `categories-hidden` — channels rail + player. The shell's categories
       rail (`WorkspaceShellContextSidebarComponent`, live sections only:
       Xtream `live`, Stalker `itv`/`radio`) folds; the channels header turns
       its category title into a dropdown that opens the same rail as a
       popover, so switching categories stays one click away.
    3. `collapsed` — player + EPG only ("theater").
- In portals, a category click brings the channels back. M3U and the
  unified-collection's channel rail treat level 2 like level 1. Global
  Favorites saves the folder rail under its own sidebar state key so the
  user can fold it independently of the channel rail. It uses the same
  header chevrons and focus handoff. The live ROOT (no selected category:
  Xtream `/live` "All Items",
  Stalker's all-items grid or its select-a-category placeholder) folds at level
  2 like any category, so the rail's hide chevron is offered there too. With no
  channels header to host the way back, each root view renders its own
  `data-test-id="live-show-categories"` button while
  `LivePanelsController.isCategoriesRailFolded()` is true: one Xtream button
  that floats over the header's leading edge (the header reserves the room), kept
  outside the loading switch so its focus survives the loading-to-ready swap;
  the Stalker `app-stalker-itv-all-items` header; or a floating handle on the
  Stalker placeholder and while a Stalker channel plays without a category.
  Level 3 hides it again in favour of the restore handle. The one exception is
  a blocked Xtream portal (`XtreamStore.isContentBlocked`):
  `XtreamContentGateComponent` then replaces the live layout with an error view,
  so the shell keeps the rail unfolded (`isLiveContentBlocked`) and the rail
  withholds its hide chevron, rather than hiding the only way back.
- Catalog rail fold: the categories rail of Movies and Series folds like the
  live one, on the user's choice (`CatalogCategoriesFoldService`). The rail
  header's hide chevron, `Cmd/Ctrl+B` and the popover's "show categories
  panel" footer write `catalog-categories-rail` (`shown` / `hidden`), kept
  apart from the live panel levels: a folded live rail still leaves the
  channel list, a folded catalog rail leaves nothing beside the posters.
  Without a stored choice the rail starts folded on a touch tablet in either
  position (`CATALOG_CATEGORIES_FOLD_QUERY`: wider than `phone`,
  `pointer: coarse`) and open in a mouse-driven window. Never at phone
  width, where the rail is the drawer. While folded, the catalog's title is
  the dropdown (`data-test-id="catalog-category-dropdown"`) that opens the
  same popover, and takes focus when the chevron folds the rail. A title's
  details then take the whole content width. Every view under a folded rail
  needs its own way to the categories: the "No category selected" view,
  which has no title, offers "Choose category" as its action, and a title's
  details (their own page in Xtream, inside the catalog view in Stalker)
  get the shell's restore handle (`app-workspace-catalog-rail-restore`,
  `data-test-id="catalog-rail-restore"`): the chevron of the live layouts'
  `.sidebar-restore` at the content pane's top-left corner, shown while the
  rail is folded and no dropdown is on screen (`hasDropdownHost`), hidden
  over a player. With it the rail's hide chevron works on those views too
  (`canBeHidden`) and hands the focus to the handle.
  In a mouse-driven window of the compact desktop band (see UI-67 below;
  a touch tablet there keeps its stored choice, and so does a page driven
  by a TV remote, `injectRemoteLayer`: the TV shell's large interface size
  is a 960px viewport, and `tv-shell/tests/tv-remote.mjs` walks the rail and
  the posters as two columns) the catalog rail is folded whatever is stored: beside it a 900px window had two posters in a row and
  a title's player 511px. The fold is derived, not stored. The dropdown's
  "show categories panel", `Cmd/Ctrl+B` and the restore handle show the rail
  there until it is hidden again or the viewport leaves and re-enters the
  band, and none of them writes `catalog-categories-rail` inside the band.
  The rail's `max-width` is `max(240px, 100vw - 620px)`, so a width dragged
  out in a large window leaves a small one about 540px of content; from
  1180px up the whole 560px is allowed.
  `catalog-categories-fold.e2e.ts` and `tablet-catalog-categories.e2e.ts`
  cover it.
- Compact desktop band (UI-67): between 641px and 1100px
  (`LIVE_COMPACT_VIEWPORT_QUERY`, `live-compact-viewport.ts`) the portal
  categories rail renders folded while the stored level is `expanded`, so the
  band, down to the 720px window minimum, still leaves the player about half
  the width.
  `LiveLayoutSidebarStateService.areCategoriesHiddenFor('portal')` derives
  this; nothing is persisted, and widening the window brings the stored level
  back. The popover's "show categories panel" unfolds the rail inside the band
  until the viewport leaves and re-enters it. The channel list's `max-width`
  is `clamp(250px, 36vw, 600px)` (`_portal-layout.scss`), so a stored or
  default width narrows with the window; the M3U Groups rail inside it caps
  itself at `min(320px, 100% - 160px)` so the channel pane keeps 160px (the
  M3U sidebar's cap is `clamp(330px, 36vw, 600px)` while it shows Groups,
  `sidebar--groups`: at the 720px window minimum 36vw left the pane 86px), and
  `ResizableDirective` neither saves a drag the CSS cap stopped nor more
  than the cap shows: an edge that did not move emits `resizeCancel` (with
  the saved width, for hosts that mirrored `widthChange`) instead of
  `resizeEnd`. The width it commits is read with the transitions of the host
  and every enclosing `.resizable-element` suspended, so a Groups rail
  released while the sidebar it resizes is still animating saves where it
  settles. The Groups view requests sidebar widths as rail + channel pane +
  the sidebar's own padding and border, measured when the drag starts, so a
  capped rail never loses that chrome on commit. At ≤960px the header's playlist switcher yields
  first (`flex: 0 4 190px`, 88px floor) to a search field with a 200px basis,
  so the Windows/Linux header, whose window controls take 196px, still shows
  a usable input at 900px; the field shrinks too, so a route's full
  set of actions never reaches the window controls. At that width a scope chip
  that only names the page ("Movies") is not rendered, because it left the
  input about 50px of a 234px field and the rail, the page title and the
  placeholder already name the scope; a chosen category keeps its dismissible
  chip, shortened to the category ("Action", not "Movies / Action"). At 780px and
  narrower no scope chip is rendered: the field is about 160px there, and the
  catalog title names the category and changes it. Inside the field the input has a 64px flex
  basis and the scope chip shrinks twice as fast, so a long scope ellipsizes
  instead of leaving the input only its padding. On Windows/Linux the
  palette trigger shows its bolt icon instead of the ~50px "Ctrl+K" label at
  that width; the tooltip keeps the shortcut. Both switch at the `laptop`
  step of the breakpoint map (see Breakpoints); `live-layout-compact-width.e2e.ts`
  pins the player share at 900×700 for Xtream, Stalker and M3U. The Windows
  and macOS CI runners have 1024px screens, inside the band, so
  `launchElectronApp` widens a narrower launch window to the default 1280px
  (`electron-window-size.ts`); a spec that needs a narrow window resizes it.
  Only a stored maximized or fullscreen startup mode keeps its window:
  macOS reports a default window that fills a small screen as maximized.
- Xtream Live TV's root view (`/live` with no selected category) follows the
  same paginated `All Items` shell as VOD and Series: a widget header with the
  total channel count, page-size controls, and page navigation above the shared
  `app-grid-list`. Use the grid list's logo-oriented live variant so channel
  logos stay contained in a compact 72px-high region instead of being cropped
  like VOD/series posters. The outer card owns the rounding; the logo region
  joins the title and programme area with straight inner corners. Logo loading
  placeholders reserve the same height, while channel rows remain unchanged.
  Channel titles use a single 20px line with ellipsis and the full name in the
  card's native tooltip; programme metadata follows after 8px without a reserved
  second title line. Keep the title at 14px and programme text at 12px.
  Selecting a channel from that root grid starts playback,
  selects the channel's category, highlights the active category and channel,
  and scrolls the category rail plus virtual channels list to the selected rows
  when those rails are visible.
- Affordances, each in the panel it acts on:
    - A `chevron_left` in the categories rail header
      (`WorkspaceContextPanelComponent`, `presentation="sidebar"`, live
      sections only) → level 2 (`hideCategories('portal')`).
    - A `chevron_right` at the start of the channels header
      (`data-test-id="live-show-categories"`) and the popover footer's
      "Show categories panel" → level 1, through the shell's
      `LiveCategoriesPopover.showCategoriesPanel()`: it sets
      `showCategories('portal')` and, at phone widths where the rail is the
      off-canvas context drawer whose open state the level does not drive,
      also opens that drawer (`WorkspaceShellContextDrawerService.open()`).
    - The category dropdown (`data-test-id="live-category-dropdown"`) opens
      `LIVE_CATEGORIES_POPOVER` anchored below itself; the list grows to
      the window's bottom edge (8px margin) and to 720px at most, so a
      600px-tall window shows as many rows as the side rail would. The token lives in
      `@iptvnator/portal/shared/util`; the workspace shell provides it
      (`WorkspaceLiveCategoriesPopoverService`, CDK overlay hosting
      `WorkspaceLiveCategoriesPopoverComponent`, which stamps the context
      panel with `presentation="popover"`) and the live layouts reach it
      through their `LivePanelsController` (`createLivePanelsController()`
      in a field initializer: level flags, the popover bridge and the focus
      handoff in one shared object, so the layout components carry none of
      it; without a provider the header keeps its plain title). The stamped
      panel opts out of the live-TV column keyboard contract
      (`columnHandoff=false`: no `#portal-categories` id, no ArrowRight
      handoff to `#live-channels`), since the dialog's focus trap would
      bounce that handoff back inside and a second id would shadow the
      folded rail's; the category sort preference is shared through
      `PortalCategorySortStateService`, so a sort picked in the popover
      survives into the restored rail. Backdrop, Escape, the footer, any
      category selection (`categorySelected` output), any router
      `NavigationStart` and any live-panel level change (`Cmd/Ctrl+B`
      reaches the layout through the dialog) close it, and so does a window
      resize across the compact band, which unfolds the rail and removes the
      dropdown without a level change; focus returns to the
      trigger. The popover host is a `role="dialog"` with `aria-modal` and a
      `CdkTrapFocus` host directive that captures focus on open, matching
      the trigger's `aria-haspopup="dialog"`.
    - The `chevron_left` in the channels header → level 3
      (`collapse('portal')`).
    - While collapsed, a floating `chevron_right` mini-fab at the left edge of
      `.content-container`, the workspace header toggle and `Cmd/Ctrl+B`
      (`toggle(surface)`) return to the level the user collapsed from, not
      always to level 1. The shortcut handler ignores events that originate
      inside `<input>`, `<textarea>`, `<select>`, or content-editable
      elements via the shared `isTypingInInput` helper. "Show playing
      channel" (`XtreamLiveChannelNavigationService`, `StalkerLiveNavigation`)
      uses `expand('portal')` for the same reason: revealing the row must not
      unfold a deliberately hidden categories rail.
- Collapsed state is owned by `LiveLayoutSidebarStateService`
  (`providedIn: 'root'`) in `@iptvnator/portal/shared/util` and kept **per
  surface** (`LiveSidebarSurface`): `m3u` (the M3U player), `portal` (Xtream
  and Stalker live layouts plus the shell categories rail) and `collection`
  (the unified favorites/recent live tab). Every participant injects the
  service and reads a derived, stable per-surface signal, never the raw
  state: the categories rail folds on `areCategoriesHiddenFor(surface)`, the
  channels rail on `isCollapsedFor(surface)`; actions are `toggle`,
  `collapse`, `expand`, `hideCategories`, `showCategories` and `setState`,
  all per surface. Nothing reads localStorage directly. Persistence lives
  under `live-sidebar-state:<surface>` and every level is restored as
  stored; the level `toggle()` comes back to is session-only. Hiding the
  list is a per-context choice: it must not follow the user from a portal to
  an M3U playlist, nor from the desktop rail to the phone bottom drawer of
  another surface. The pre-split shared key `live-sidebar-state` is forgotten
  on service construction and never read — a stored `collapsed` there hid
  every channel list in the app behind a 32px chevron and survived restart,
  "Remove all playlists" and re-import (issue #1458).
- The control never moves. Inside the rail a `mat-icon-button` with
  `chevron_left` hides it; while collapsed a floating `chevron_right` mini-fab
  sits at the left edge of `.content-container`. Because both of those live
  in the thing they hide, the workspace header additionally renders
  `view_sidebar` (`headerSidebarToggle`, `WorkspaceShellHeaderService`) on
  every route that renders its own rail — M3U `all`/`groups`, Xtream `live`,
  Stalker `itv`/`radio` (`resolveRouteLiveSidebarSurface`). It stays in place
  in both states, uses `aria-pressed` (pressed = rail visible) and tints
  primary only while the rail is hidden, since the hidden state is the
  exception that deserves the cue. Collection pages are deliberately excluded:
  only the page knows whether its live tab, and therefore the rail, is on
  screen, so its own header toggle beside the content switch stays the owner.
  At the phone breakpoint (≤640px) the header toggle is hidden: the rail is a
  bottom drawer there with its own toggle and the header has no spare width.
- The workspace rail's footer holds the household profile switcher on a
  self-hosted server with profiles on: a 44px `nav-item` button, `app-region:
  no-drag`, showing the active profile's avatar, named by `aria-label`, that
  opens a `mat-menu` of the other profiles and "Manage profiles". It sits
  after the server-storage status, not inside it, so it shows with a connected
  server even where that status does not; a host without a connected server
  renders no extra DOM.
- While the rail is collapsed and nothing is playing, every live host renders
  `app-channel-list-hidden-state` (`@iptvnator/portal/shared/ui`) instead of
  the "select a channel" empty state: a title that says the list is hidden, a
  one-line hint naming the shortcut, and a full-size "Show channels list"
  button wired to the same toggle. `app-portal-empty-state` renders it
  through the shared `app-state-view` (see Empty, Error And Offline States),
  with its optional `hint`, `actionLabel`, `actionIcon` inputs and `action`
  output.
- A folded rail is 0px wide but still rendered, so it also carries `inert`
  (`isContextPanelInert` on the shell rail, `isSidebarCollapsed` on the
  Xtream/Stalker channels rail) to leave the Tab order and the accessibility
  tree; the shell rail skips `inert` while it renders as the open phone
  drawer, whose stylesheet ignores the folded state — and the rail's hide
  chevron is withheld there for the same reason (`canHideCategories`).
  Every level change removes or inerts the very button the user activated,
  so focus drops to `<body>`; the side that gains the replacement affordance
  picks it up after its next render via `focusIfFocusLost()`
  (`@iptvnator/portal/shared/util`): the layouts' `LivePanelsController`
  installs `handoffFocusOnLiveSidebarChange()` over the EFFECTIVE level and
  focuses the floating restore handle at player-only or the show-categories
  button while the rail is folded. If a view change removes a focused
  category control while the rail stays folded, the controller passes focus
  to the replacement show-categories button. The shell sidebar watches the
  rail's fold state and focuses the control the context panel names
  (`focusTarget()`: its hide chevron, or its first header action when the
  chevron is withheld) and,
  while none is rendered (categories loading, a failed load), the
  `tabindex="-1"` aside itself — only on transitions, and never when another
  control still owns focus.
- The CSS class `.sidebar-collapsed` (channels rail) and
  `.context-panel--collapsed` (workspace shell categories rail) both override
  the inline width set by the `appResizable` directive with
  `width: 0 !important; min-width: 0 !important`. The directive's persisted
  width is preserved so uncollapsing restores the user's previous resized
  width. Both rails share the same 180 ms width transition so motion stays in
  lockstep. The dropdown reuses the static heading's type so folding the rail
  does not move the title; the caret is the only added ink
  (`_portal-sidebar.scss`).
- The Xtream Live TV All Items header reserves room for the floating
  show-categories button when the category rail is folded and for the
  restore button when both panels are hidden, including at phone widths.
- At the phone breakpoint the M3U layout's bottom-drawer rule overrides the
  desktop collapse to `height: 0` instead of `width: 0`. The floating restore
  handle stays visible there: the collapse toggle is reachable by touch, so
  hiding the handle left a phone with no way to bring the list back short of
  `Cmd/Ctrl+B`. The phone context drawer ignores the folded state entirely
  (the user explicitly opened it).

### EPG Card

- Radius:
  `11px` (`.epg-timeline__block` in
  `libs/ui/epg/src/lib/epg-timeline/epg-timeline-track.component.scss`)
- Neutral cards use low-contrast surface treatment
- Current card uses selection surface and selection border
- Description should clamp rather than overflow

### Sticky Header

- Keep the title readable above content
- Use a solid or near-solid backing surface
- Do not let it overlap or cover player controls
- The count or note beside the title is plain text on the title's baseline
  (`standard-panel-subtitle()` in `_panel-header.scss`), never a pill and
  never a second line, in every panel header

## Workspace Xtream Sync Overlay

The import/refresh card pairs a near-opaque `--app-widget-bg` surface with
app-owned text colors in both themes. Blur belongs to the backdrop; card text
must not depend on an unprovided Material system surface token. Phase text uses
the primary foreground, and explanatory/progress copy uses a readable blend of
primary text and the widget surface instead of the decorative muted token.
Local and remote badges, and the outlined cancel button, resolve their text,
surfaces and interaction colors together. Electron provider E2E coverage holds
a cache read open and checks text contrast across live theme changes.

## Progress Bars

Channel preview progress and EPG current-program progress should stay visually aligned.

### Watch progress colour

A title's watch progress (its resume share, `progressPercent`) has exactly one
colour per context, and never a literal of its own:

- **App chrome** — dashboard rail cards and the hero, catalog grids and season
  episodes (`app-progress-capsule`, and the episode items' own 3px bar):
  `--app-progress-color`, declared per theme in `apps/web/src/m3-theme.scss`
  as that theme's `--app-selection-color`, and declared again inside
  `.dark-theme` because a derived custom property resolves where it is
  declared. The capsule's green from 90 % marks a finished title; it is a
  status, not progress.
- **Over video** — the dock timeline, the Up next card, the Up Next rail and
  the fullscreen episode panel: the player's fixed `--pc-progress` (accent
  blue `#4f8eff`), never an app token, because the player palette is
  theme-independent (see Player And EPG Theme Boundaries). An episode
  therefore reads the same in every player surface. The rail and the episode
  panel render beside the controls host, outside its `--pc-*` scope, so they
  declare the token on their own `:host` with the `progress-token` mixin of
  `libs/ui/playback/src/lib/player-controls/_player-palette.scss`.
- ArtPlayer's legacy skin takes a colour string, not a custom property, so it
  gets `PLAYER_PROGRESS_COLOR` (`player-palette.ts`), which a spec pins to the
  Sass value.
- Live programme progress next to a LIVE marker (the dashboard's live rail and
  live hero slides) keeps `--app-status-live`; EPG programme progress keeps the
  fill described below.

Specs hold the rule in each owning project: `m3-theme.spec.ts` (web: the token
in both theme contexts), `player-progress.palette.spec.ts` (ui-playback),
`progress-capsule.component.spec.ts` and
`season-container.progress-colour.spec.ts` (components) and
`dashboard-progress-colour.spec.ts` (workspace-dashboard-feature).

### Track

- Height:
  `6px`
- Shape:
  full pill radius
- Neutral background:
  medium gray or neutral surface tint
- Include a slight inset edge so the remaining duration is visible

### Fill

- Use `--app-selection-color`
- Add a subtle sheen, not a heavy gradient
- Add a restrained glow, not a neon effect

The progress bar should clearly communicate:

- completed duration
- remaining duration

Avoid making the track too faint, especially in dark theme.

## Loading States

Two loading states exist, chosen by whether content is already on screen.

### First load: skeleton

Nothing is rendered yet, so the skeleton replaces the whole content area and
mirrors the row/card geometry it precedes (see Channel List Item and Cover
Grids). The unified Favorites/Recent page gates this on `isLoading`, set only
while its item list is empty.

A skeleton takes its boxes from the code that draws the content, not from
copied values: the same Sass mixins for every box that sets a height (header
padding and minimum height, row and card size, track bleed, gaps), and for
text a line box of the real font size and line height with a shorter shimmer
bar inside it. Copied values drift: the M3U channel list moved down by 19 px
when its playlist loaded, and the dashboard rail skeletons were 2:3 posters
in front of 84 px channel cards.

- The channel list views and `app-channel-list-loading-state` share
  `libs/ui/components/src/lib/styles/_channel-list-layout.scss`. The loading
  state takes the view and hides its headers where the loaded view does
  (`showHeader`, compact lists). Group loading and loaded rails both inherit
  the shared navigation list's top inset so their rows stay aligned.
- The dashboard rails and `lib-dashboard-rail-skeleton` share
  `libs/workspace/dashboard/feature/src/lib/rails/_dashboard-rail-geometry.scss`.
  A skeleton takes the `layout` and `aspectRatio` of the rail it precedes:
  channel cards for live favorites, 16:9 cards for sources, posters with a
  title and a meta line otherwise.
- `apps/electron-backend-e2e/src/skeleton-geometry.e2e.ts` holds the IPC
  channel that answers each loading state, compares the skeleton's header,
  first-row and rail boxes with the content's to 0.5 px at 1280×700, and keeps
  the dashboard's layout-shift score from skeleton to content at or under
  0.01. A whole subtree swapped for new nodes does not count as a layout
  shift, so the positions are compared directly.

### Pages of independently loading blocks: delayed skeletons

The dashboard renders each rail as soon as its own data arrives, and several
rails resolve empty on a normal profile. A per-rail skeleton shown
immediately therefore flashed for a few tens of milliseconds and collapsed,
pulling every rail below it upwards (a layout shift of about 0.23 on each
launch with sources). Rail skeletons are gated per rail
(`createRailSkeletonGates` in
`libs/workspace/dashboard/feature/src/lib/rails/dashboard-skeleton-grace.ts`):

- a skeleton waits out a grace period (`DASHBOARD_RAIL_SKELETON_GRACE_MS`,
  300 ms) counted from when *that* rail started loading, since Xtream and
  TMDB rails start after the local ones;
- it never appears above a rail that already shows cards: the placeholder
  would push visible content down, and back up if the rail resolves empty,
  while the real rail inserts at most once;
- once shown, it stays until its own rail finishes, so skeletons do not
  vanish in a cascade when the first real rail arrives.

The top block (the dashboard hero) keeps its immediate skeleton: it reserves
the space above everything else, where a late insertion would push the whole
page down. For the same reason it stays until every source that can fill it
has loaded, not only the first one. Use the same rules for any page that
stacks independently loading blocks.

Skeleton blocks use one shimmer, `libs/ui/styles/_skeleton-shimmer.scss`: a
fill mixed from `--app-on-surface` (8%, with a 16% highlight), so it reads on
both themes. The dashboard rails used to sweep between `--app-widget-bg` and
`--app-widget-header-bg`, 1.04:1 apart on the light theme.

The movie and series detail hero has an immediate skeleton too, built from
the shared shimmer at the loaded hero's geometry: stage height, bottom-aligned eyebrow, title,
one row of chips, two description lines, the action row and two credit lines.
The Xtream series page adds an episodes section skeleton under it, and the
Stalker series hero holds the Play button's place
(`app-detail-action-skeleton`) while its seasons load.

### Collection header layout

Favorites and recently viewed keep title and icon actions together, with
content-type and source-scope tracks in a separate filter group. At a pane
width of 800 px or less the filters take another row; whole tracks wrap
without shrinking their translated labels. Clear stays in the action group,
so additional content types cannot push it outside the pane. DOM order follows
title, actions, filters in both layouts.

The first-load header uses inert, hidden translated segments with the loaded
controls' metrics, rather than fixed English placeholder widths. Once data is
available, only the supported type filters render. The live tab owns its
responsive axis through the shared portal layout; its parent must not override
the phone column with a row. Scope reloads retain the existing mounted player
and scroll ownership described below.

### Reload with content on screen: non-destructive indicator

A reload of a list that is already rendered (the collection page's
"This source ↔ All sources" scope switch, a favorites reload) must never
swap back to the skeleton: that unmounts a playing channel, drops focus from
the toggle the user just clicked, and flashes on fast IndexedDB/SQLite answers.
Instead keep everything mounted and layer feedback on top:

- an indeterminate `mat-progress-bar` (2 px track, `--app-selection-color`
  fill) absolutely positioned over the header's bottom separator, so its
  appearance never shifts content;
- `aria-busy="true"` on the content region for the whole reload;
- the list or grid dims to opacity `0.6` with a 160 ms transition (`0ms` under
  `prefers-reduced-motion: reduce`). The player is never dimmed — the live tab
  dims only its channel rail.

**Grace period.** The bar and dimming render only once the reload has run for
`COLLECTION_RELOAD_INDICATOR_DELAY_MS` (180 ms); a reload that settles sooner
shows nothing. `aria-busy` is set immediately, since it does not paint. A
superseded reload keeps the earliest deadline and never clears the indicator;
only the latest request's completion does. Reference implementation:
`createCollectionReloadIndicator` in
`libs/portal/shared/data-access/src/lib/collection/collection-reload-indicator.ts`.
Controls that triggered the reload stay enabled and reflect the requested
value at once (`scope.set()` runs synchronously before the load starts).
Because the rows on screen then belong to the PREVIOUS request, actions on
them (Clear, drag reorder) must bind to the request that loaded those rows,
never to the toggle's current value — "This playlist" applied to still-mounted
global rows would delete other playlists' favorites or write foreign URLs
into this playlist (`loadedRequest` on `UnifiedCollectionDataService`, which
the collection page reads through its own `mutationRequest`).

## Navigation Lists

Use the shared `nav-list.scss` treatment for sidebar and context-panel list items.

### Rules

- Keep labels one line with ellipsis
- Keep icon area clear from the selection border and any decorative rail
- Hover is neutral surface, not the selected color
- Selected state uses the shared selection recipe

If the label is too long for the rail, shorten the label key instead of shrinking the component until it becomes inconsistent.

## Detail Actions And Episode Surfaces

The action row never wraps on a desktop window: the primary, the Trailer
button, then the 44px icon buttons and the "…" menu. Season and series
actions (mark watched, download season, reset progress) live in that menu
and drive the season container's presenters. Collection details also keep
“View in portal” in that menu, in a navigation group before the provider
actions, regardless of how many hero buttons are visible.
At the phone breakpoint, Trailer uses a 44px icon button with its translated
accessible name. Playback keeps its label and the action row can wrap when
additional controls or long localized labels need more room.

Every section below the hero (Episodes, Cast & crew, Similar) uses
`app-detail-section-header`: an 18px/600 title, a muted 12.5px tabular
counter, a lead slot (up to four seasons the season tabs, a segmented
control; past four the season dropdown, a small secondary button with a
chevron) and an end slot (the list/grid toggle, rail arrows). Sections sit 56px apart, with 16px
between a header and its content and 56px after the last one. The Episodes
counter reads "N episodes · M watched". The list/grid switch is the same
segmented control with 30×26 icon segments; the list is the default view.

Episodes render through `app-episode-item` as a flat list row or grid card,
never a bordered box. A row is a number column, a 168px 16:9 thumbnail (with
a light hairline border so its edge survives the light theme), the title with
a "46 min · 12 Jan" meta line (time left once started, "Resume at 12:34" when
no runtime is known, "4K · HEVC" last when the provider states the picture
size) and the plot clamped to
two lines at 74ch, and a 112px action slot. Rows are separated by a hairline
that gives way around a hovered, focused or highlighted row. Watched episodes
carry a check badge on the thumbnail and muted text, and never a bar; a
started one gets a 3px bar and the time left. Mark watched, download and "…"
(Episode details, Play from beginning) are always laid out and only fade in on
`:hover`/`:focus-within`, so nothing shifts. The whole item is one stretched
button: Tab focuses it and Enter plays. The playing episode, else the most
recently watched unfinished one, is highlighted. Without distinct stills the
thumbnails show a dimmed fallback, not a column of bright posters. The season
picker never shows a season poster: chips up to four seasons, a menu button
from five whose rows read "Season N" and "N episodes · M watched" (the second
part left out at zero, and no count at all for a lazy Stalker VOD season the
portal has not answered yet — `seasonLoadStates`). The selected season's
synopsis sits under the header,
offset 52px to the number column and 24px above the list, only when present;
one that repeats the series description (or is cut short from it) is dropped,
and without one no row renders.

A season whose final episode data has no plot and no usable still (a still
equal to the series poster or the season cover counts as none) renders bare:
44px rows of number, title, meta and an inline check or 72px bar, the same
action slot, and no grid toggle. Only some stills or plots missing keeps full
rows (dimmed tile, line left out). While the provider list is outstanding,
and while a TMDB lookup that could still fill a season that would otherwise
render bare is outstanding, the episodes are skeleton rows at the full row's
geometry (`app-episode-skeleton`); a season the provider already describes
renders at once and the metadata lands in place. The state is decided from
data (`episode-meta-state.util.ts`); the metadata wait is only capped
(`EPISODE_METADATA_WAIT_MS`, 4s) because TMDB requests carry no timeout, and
it never applies to a season without episodes, which no host enriches. At a
pane width of 480px or less the thumbnail shrinks to 96px and the actions
take their own row under the text. Keep these treatments in the shared season
components so Xtream and Stalker share the same behavior.

Browser regression coverage measures the composited neutral edges and selected
toggle fill, in addition to capturing light/dark grid and list screenshots.
Hero action edges use matching pixels from rendered screenshots with the border
visible and transparent, retaining the artwork and gradient behind the button;
flat ancestor-color compositing is only appropriate outside that layered hero.

## Downloads

The Downloads workspace (`libs/portal/downloads/feature`) is ordinary app
chrome, not a feature-specific skin. Behaviour lives in the
[download manager contract](download-manager.md); its look follows this
document.

- Header: the collection-page header (`.collection-header` in
  `unified-collection-page.component.scss`): transparent, a `--app-separator`
  hairline, `--app-space-2-5` / `--app-space-4` padding and a
  `section-title` heading. The folder path is muted mono text, not a field.
- Sections: the dashboard rail title (`.rail__title`) with an
  `.app-count-badge`; queue rows sit in one bordered `--app-widget-bg`
  panel with `--app-radius-xl`.
- Ready cards follow the dashboard rail cards: `--app-radius-xl` artwork with
  the widget-header border, a `card-title-type` title that turns
  `--app-selection-color` on hover, and an episode chip tinted from the
  selection color. No image zoom, no primary-tinted placeholder.
- Status tags map one-to-one to status tokens, tinted with
  `color-mix(in srgb, <token> 12%, transparent)` and the token as text:
  queued and paused are neutral (`--app-neutral-tag-surface`), downloading is
  `--app-status-info`, failed and canceled `--app-status-danger`, a missing
  file `--app-status-warning`, and a recording in progress
  `--app-status-live`. A row needing attention is marked by its tag, not by
  a tinted row background.
- Transfer progress is the house track (6px pill, `--app-progress-color`
  fill) set through `mat.progress-bar-overrides`; recordings use
  `--app-status-live` for the fill.
- Byte counts and paths use `scales.mono` (`--app-font-mono`), skeletons the
  shared `skeleton-shimmer` block, radii and spacing the `--app-radius-*`
  and `--app-space-*` scales.
- Download queue rows never show a raw `errorMessage` (it can hold paths,
  URLs or system errors): the status tag and a translated reason from
  `download-error-reason.ts` carry the failure.
- Offline season tabs stay on the kit's segmented track rather than
  `app-season-tabs`: they must render unknown season numbers and own their
  tab/panel pairing.
- Offline episodes reuse `app-episode-item` and `app-episode-view-toggle`
  with the layouts from `libs/ui/styles/_episode-layout.scss`. A host that
  projects an action through `[episodeItemActions]` styles it with
  `episode-layout.action` (and `action-on-artwork` in grid cards), because the
  item's encapsulated styles do not reach projected content.

## Settings Surfaces

Settings use the same system but are flatter than content-heavy views.
Reference: `libs/workspace/settings/feature/src/lib/settings.component.scss` and the
per-theme tokens in `apps/web/src/_settings-theme.scss`.

### Structure

- The sidebar is a 20px "Settings" title over four groups (App, Library,
  Devices, Data), with About pinned to the footer beside the installed
  version and an update badge. The active item is a soft selection fill with
  tinted text and no border, so the list never shifts. Back lives in the
  workspace header and Esc runs it. Section pages are defined once in
  `SETTINGS_SECTION_DEFINITIONS` (`libs/workspace/shell/util`).
- Appearance follows General in App and owns theme palettes, cover size and
  cover titles. General owns language, startup, channel names and portal
  connectivity. Sections share one parent form: navigating between them keeps
  staged edits and the live theme preview without persisting either. Save and
  Discard apply across sections; dirty markers and search results use the
  section that owns the control.
- Each page is a title (26px) and one-line subtitle, then sections: a 14px
  heading, an optional description and action buttons, and a card.
- Rows (`.setting-item`) are a label column (13.5px title, description
  capped at 56ch) and one right-aligned control column. Put every control in
  that column, including segmented controls; the page is a size container
  and rows stack under 600px of pane width. Keep `data-setting-id` on every row: settings search and the
  command palette reveal rows by it, and the registry spec checks the index
  against the templates.
- The section title is the page's `<h1>` and the card titles (and the About
  page's Support card) are its `<h2>`s;
  a row title is a `<div class="setting-item__title">`, not a heading (see
  [Headings And Landmarks](#headings-and-landmarks)). Form-heavy pages
  (Connectivity) use the same rows: fields stack full width in a
  `.setting-item--full-control` row with a `.setting-item__control--stack`
  column, button rows use `.inline-actions`, and status lines sit in a
  `.setting-item__sub` under the row they report on.
- Controls: `.settings-select` is a 220px outlined select without a floating
  label (the row title names it; pass `aria-labelledby`); boolean settings
  are `mat-slide-toggle` switches; segmented choices use `.theme-switcher`,
  the kit's segmented track built from `segmented-track` and `segment`; `.settings-chip` marks rows that apply after a restart or are
  experimental; `.settings-callout` (`--info`, `--warn`) sits under the row
  it explains inside `.setting-item__sub` and only while that choice is made.
- Destructive actions keep the confirm dialog from the Dialogs section; the
  row itself uses `.app-destructive-button` on a flat button.
- Ordinary settings actions use `mat-flat-button` with the shared secondary
  role from the lazy settings stylesheet; `.settings-primary-button` marks the accent
  action (install/download, browser import, or the empty EPG prompt). Text and
  icon actions use the kit ghost roles. Save keeps its dedicated CTA pair.
- The save bar floats over the content column while the form is dirty with
  the change count, Discard and Save (Cmd/Ctrl+S); the sidebar marks pages
  with staged edits. A saved change that waits for a restart shows a sticky
  notice at the top of the page.
- Save writes only the paths that differ from the form's saved baseline
  (`pickChangedSettings` in `settings-form-rebase.ts`); a changed dashboard
  rail goes out over the rails as stored now. Settings another surface wrote
  while the page was open (the command palette's player switch, or any
  other store writer) keep their value, and after Save the untouched
  controls show the stored values. A staged edit wins over an outside
  change to the same setting. A staged EPG source list is saved together
  with sources added elsewhere since the page loaded, but it also keeps a
  source removed elsewhere meanwhile (the list on the page wins). A setting
  already submitted by a Save awaiting acknowledgement is written again by
  the next Save, so an edit reverted to its saved value still takes effect.
  An EPG retry keeps sources added elsewhere, including ones merged by the
  earlier Save. Outside EPG additions are merged from the saved record in the
  write transaction, so a failed import cannot contribute sources. Saves
  without EPG edits also reuse the committed source list. Desktop receives
  the merged settings except the parental-lock switch, whose dedicated
  writer owns its native mirror and rollback.
- A backup import brings in restored EPG URLs and keeps staged edits.
  Save acknowledgements adopt committed EPG sources, so an unfinished import
  cannot make its sources appear saved in the form.
  If overlapping settings writes fail, the EPG list falls back to the last
  list that reached storage. A playlist-only restore during a pending removal
  keeps the removal staged for retry if storage fails.
  The form becomes pristine when it has no edits or pending Save failures.
  Discard reloads stored values.

### Light Theme

- Prefer white or near-white cards
- Use app-owned neutral borders, or a proven Material token with a real
  fallback such as
  `var(--mat-sys-outline-variant, var(--app-widget-border))`
- Keep active sections mostly defined by outline and subtle tint
- Avoid dark translucent backgrounds

### Dark Theme

- Denser tinted surfaces are acceptable
- Neutral rows can use low-opacity dark overlays
- Keep strong blue tint reserved for active sections and selected items

## Dialogs

- **Name.** Every dialog has a `mat-dialog-title`; Material points the
  container's `aria-labelledby` at it. A custom-styled title keeps the
  directive and overrides Material's headline padding and 40px `::before`
  strut, as the programme dialog does.
- **Order.** Dismiss first, primary last. With end alignment the primary sits
  on the inline end: the right in LTR, the left in RTL.
- Body actions opt into the shell's `mat-flat-button.app-dialog__secondary`
  role (add `app-dialog__secondary--sm` for dense bulk tools), or
  `mat-button.app-dialog__ghost` for a text action, or
  `mat-icon-button.app-dialog__ghost-icon` (the kit's 32px square) for an
  icon action such as copy or previous/next. The footer remains the
  decision row. A separate EPG save explicitly says “Save EPG sources”.
  The playlist editor's main Save also includes valid pending EPG rows, while
  the separate action applies only EPG changes immediately. Track draft rows by
  their form controls and reset the first control in place after applying them,
  so the displayed input clears along with its value.
  EPG rows show recorded provenance and a separate global-settings status. Name
  actions by scope: “Add to global EPG settings”, “Remove from this playlist”,
  “Remove new source” and “Add another source”. Explain immediate enable/removal
  versus saving new rows. Keep unselected detected sources in the kit's native
  disclosure with “Enable for this playlist”; after an action removes or disables
  its button, move focus to a remaining source action or the add-row action.
- **Phone.** Below the phone width a form, list or picker dialog
  (`dialogSize('md' | 'lg')`) is a full-screen dialog: the preset adds the
  pane class `DIALOG_PHONE_FULL_PANEL` and the shell's stylesheet opens that
  pane edge to edge, with the header clear of the status bar, the footer on
  the bottom edge above the home indicator and the body as the only
  scroller. A confirmation or a PIN prompt (`sm`) stays a small centred
  window, and from the tablet width up every dialog is a window. A call site
  that sets its own `panelClass` after the spread passes the class along, as
  the programme dialog does; `phone-dialogs.e2e.ts` measures both widths.
- **Shell.** A dialog's markup is `app-dialog-shell`
  (`@iptvnator/ui/dialog`, re-exported from `@iptvnator/ui/components`; its
  own project so `ui-epg`, which `ui-components` depends on, can use it):
  the heading (its `mat-dialog-title`, so the container is named by it), a
  required one-line subtitle and a 40px icon tile (`iconTone="warn"` for a
  destructive question), the body as default content, and a footer
  rendered only when an element with
  `appDialogFooter` wraps the actions (`appDialogFooterStart` wraps a Clear
  action or a notice at the footer's start, `appDialogHeaderEnd` a chip
  before the close button); a conditional action sits inside the wrapper,
  since a control-flow block at the top level is projected into the body.
  Every dialog uses it, the programme dialog and the EPG trust prompts
  included; only the command palette draws its own surface (its search
  field is its header), and the EPG import panel is a floating panel, not a
  dialog. `dialog-subtitle-guard.spec.ts` in `ui-dialog` fails on a dialog
  component outside the shell or a shell without a subtitle.
- **Header.** Every header has an icon, a title and a subtitle; the tile
  centres on the heading block (`align-items: center`), so a one-line and a
  wrapped title both sit level with it, and `dialog-shell.e2e.ts` measures
  it. The subtitle is one short sentence fragment in sentence case that
  says what the dialog is for, or the data that explains it best: the
  source and its type through `sourceDialogSubtitle()` ("Living room ·
  Xtream account"), a version, a season and episode, a host, a channel.
  Type nouns follow decision D6 ("source" generic; "M3U playlist", "Xtream
  account", "Stalker portal"; "provider" only for the content company).
  `ConfirmDialogData.subtitle` is required for the same reason; the message
  stays in the body. A dialog title drops a menu label's ellipsis.
  A dialog with a hero band (the
  account info dialog) keeps the band as the body's
  first block, edge to edge through negative margins, with its title and
  subtitle in the shell's header and its status pills in
  `appDialogHeaderEnd`; a media dialog (trailer, episode info) does the
  same with its frame or still. A read-only details dialog (channel
  details) is one definition list instead: only the values that are set,
  a copy button on addresses and ids, and the missing fields named in one
  line, never one "Not provided" per row. Widths come from `dialogSize()`; the two
  account dialogs keep their wider explicit width for their stats grid, and
  the trailer its 880px for a 16:9 frame. A picker whose list should scroll
  under fixed search and bulk actions sets `bodyLayout="column"`: the body
  becomes a flex column, its wrapper `flex: 1 1 auto; min-height: 0` and
  the list `flex: 1; overflow-y: auto`. A child cannot size itself from the
  body's height (`height: 100%` never resolves on a flex item), so without
  it the whole body scrolls and the controls scroll away.
  Footer
  buttons take the kit look from the shell: `mat-button` ghost,
  `mat-flat-button` accent, `mat-flat-button.app-dialog__secondary`
  secondary; `.app-destructive-button` keeps its tint. The frame itself
  (16px panel on the widget surface, hairline border, popover shadow,
  tinted blurred backdrop) is global in `m3-theme.scss` and reaches every
  dialog; a dialog that draws its own surface strips it through its panel
  class, as the command palette does.
  The shell sizes from the surface, so an opener's tighter `maxHeight`
  holds, caps itself at the viewport minus the preset's margins otherwise, and
  lets only the body scroll; under 600px of height the cap comes off and the
  surface scrolls the whole dialog, so a stacked footer never squeezes the
  body to a sliver. A dialog without a footer keeps its body scrolling
  there: its header × is its only in-dialog dismissal and stays in place.
  Read-only account and shortcuts dialogs opt into `bodyFocusable`: the
  named content region is the first keyboard stop, so PageDown and arrow
  keys scroll the information without moving the header, as the programme
  dialog does: its channel logo is the body's first block, its archive
  tools sit in the body and its Close and watch actions in the footer.
  The shortcuts dialog opens by key, so it focuses the dialog itself
  (`autoFocus: 'dialog'`) and the region gets its ring only after Tab. Its
  sections are a heading over plain rows with quiet key caps: no cards, icon
  tiles or capitals, and "+" only between keys pressed together.
  Forms keep their first control as the initial stop.
  Account dialogs use a 960px cap, a neutral statistics band and flat detail
  sections. Phone statistics use two columns while detail rows stack; an
  unpaired Stalker statistic spans the row. Status text uses the theme's
  success/expiry text tokens, and
  loading shimmer stops under reduced motion and never remains on errors.
- **Dismiss.** The shell's header × (named "Close dialog", so a footer
  "Close" stays the only button of that name) and the footer
  "Cancel"/"Close" both dismiss; a dialog never adds a second footer
  dismiss. The × is the last
  element in the DOM, so `first-tabbable` autofocus lands in the body and
  Tab reaches it after the footer. Escape and the backdrop still close.
- **One row.** Action labels are short verbs ("Cancel", "Discard", "Save"),
  not phrases, so the row fits one line in every locale at the dialog width.
  Secondary actions tied to one part of the content stay with that content
  (the programme dialog's archive tools sit under their notice), so the
  footer is only the dismiss and the primary.
- **Phone.** At the phone breakpoint an action row may stack: one full-width
  button per row, in DOM order (dismiss on top, primary at the bottom). The
  settings unsaved-changes dialog is the reference;
  `settings-unsaved-dialog-layout.e2e.ts` in `web-e2e` measures it in six
  locales. The programme dialog stacks its archive tools the same way under
  640px, letting a long label wrap inside its button; the Electron
  `epg-timeline-interaction.e2e.ts` measures it in French at 360px.
- **Width.** An opener spreads a size preset first, `...dialogSize('sm' |
  'md' | 'lg')` (440, 560 and 760px with the viewport limits), then its own
  options. `sm` is a confirmation or a PIN prompt, `md` a form or a list,
  `lg` a picker with a grid, a table or long text. The helper imports
  `MatDialogConfig` as a type only, so a root service may use it without
  putting Material's dialog on the startup path; `MAT_DIALOG_DEFAULT_OPTIONS`
  is never provided at the root for that reason. A dialog with several
  openers is opened through one helper that owns its config, so its width
  never depends on the entry point: `EpgProgrammeDialogService` opens the
  programme dialog at the `md` preset from the timeline, list, guide and
  channel rows, with a panel class that names its pane.
  Playlist editors use `openPlaylistInfoDialog()` from every entry point:
  its `md` preset supplies both width and the explicit viewport height cap that
  the short-window surface scroller needs. EPG rows keep their action buttons in
  one horizontal group below the full-width field on phones; field columns have
  `min-width: 0` and draft rows have an explicit gap.
- **Destructive actions.** Material only emits `warn` button colors for M2
  themes, so the `color` input is a no-op here. A button that removes or
  discards user data uses the global `.app-destructive-button` class from
  `m3-theme.scss`, as the unsaved-changes dialog's Discard does. It is the
  kit's red tint on the `--app-danger-*` tokens per theme (tinted fill and
  red text for filled and outlined buttons, red text for text and icon
  buttons), never a solid error fill; hover changes the fill only, and a
  disabled button is the same button at 40% opacity.
  Confirmations go through `DialogService.openConfirmDialog` with a
  translated verb as the required `confirmLabel` ("Remove playlist",
  "Clear") and `tone: 'destructive'` when the action loses data; the dismiss
  defaults to "Cancel". Never confirm with "Yes"/"No". When the verb itself
  is "Cancel …", pass `cancelLabel` "Close" so the two buttons do not read
  alike. `theme-tokens.e2e.ts` checks the label and the danger tint in both
  themes.
- **One control per action.** A page offers one control for a destructive
  action. Clearing a favorites or recently viewed tab goes through
  `createClearCollectionAction` (`unified-collection-clear-action.ts` in
  `portal/shared/ui`), from the collection page's button and from the command
  palette alike; the shell
  header does not repeat it. `recent.e2e.ts` checks the single control and
  the single confirmation on M3U, Xtream and Stalker recently viewed pages.

## Floating Panels And Toasts

- **Connection banners.** Source-sync notices (including lazy-load recovery)
  and the workspace server-storage banner use the shared `scales.body(20px)`
  role: 13px/400, the app font family and normal tracking. They must not
  inherit the page's 16px body size. Recovery actions retain the small kit
  button's 13px/600 role; dismiss controls retain their accessible target.
  The global source-sync notice sits below the app viewport in both Electron
  and PWA. A cached-library outage can be dismissed until the next launch;
  blocking recovery states keep their recovery actions without a close button.
  PWA update cards clear connection notices with the same responsive bottom
  spacing used for save bars and toasts, keeping recovery actions reachable.
- **Frame.** A floating, non-modal card anchored to a viewport corner (the
  EPG import panel at the bottom left, the update notification at the bottom
  right) takes `controls.floating-panel` from `_app-controls.scss`: the
  dialog's widget surface and popover shadow, the menu's `--app-line-strong`
  hairline, a 12px radius between the dialog's 16 and the menu's 10. The
  panel keeps its own anchor, width, z-index and entrance; the notice that
  replaces a panel whose deferred chunk failed to load shares the frame.
- **What's new card.** `app-whats-new-card` takes the update notification's
  corner and frame at 368px, with a 196px picture between the header and the
  text. It never shows together with an update notice. Conditions and texts:
  [release pipeline](release-pipeline.md#whats-new-cards).
- **External player bar.** `app-external-playback-dock` is docked, not
  floating: a 64px strip on `--app-rail-bg` with one `--app-line-strong`
  hairline on top and no radius, gradient or shadow. The player name is a
  neutral tag. A failure colours only its icon and message
  (`--app-danger-text`), and the message wraps to three lines on a narrow
  window. Close player is `secondary-button(sm)`, Dismiss `ghost-button(sm)`;
  both drop to a 32px icon at the `compact` step.
- **Header.** `floating-panel-header` is the row (hairline under it) and
  `floating-panel-title` the title: the kit's 12.5px uppercase label with an
  18px accent icon. Header actions are `ghost-icon-button(28px, 18px)`, row
  actions 24px; neither keeps Material's 48px touch target, which used to
  push a horizontal scrollbar into the list. The PWA update notification gives
  its dismiss action a 44px target on touch screens.
- **Actions.** Buttons inside a panel follow the dialog footer: one accent
  action (`accent-button(sm)`), a secondary beside it (`secondary-button(sm)`
  on a `mat-flat-button`), never an outlined button. The update card's
  release notes and download/install buttons are the reference.
- **Toasts.** `NotificationService` has three variants, each a
  translation key with optional values: `success` (2.5 s), `info` (5 s)
  and `error` (5 s with Close; with an action such as Retry or Trust host it
  stays until dismissed, and a lazily loaded component toast puts a Close
  button beside the action, since a text snack-bar has room for one). A caller may pick another preset (`short`,
  `default`, `sticky`) but never a position: every toast sits at the bottom
  centre, and Settings lifts it above the save bar (`aboveSaveBar`). Errors
  are assertive (`role="alert"`), the rest polite (`role="status"`).
  Material skips the enter and exit animations under reduced motion
  (`material-motion.e2e.ts`). The look comes from one global rule in
  `styles.scss`: the widget surface with the hairline and shadow on a 10px
  panel, 13px text in the heading colour, the action as accent text without
  a ripple; `app-notification--success` tints the hairline with
  `--app-status-success`, `app-notification--error` takes a danger-tinted
  surface and hairline with the action in `--app-danger-text`. An error
  never shows a provider's or an exception's text: the key names the
  failure, values carry only names, counts and dates, and the `code` option
  appends a bounded machine code such as `(ETIMEDOUT)`. A toast whose body
  is a component (the source removal's Undo) opens through
  `fromComponent`. A toast about something that can end first (the
  playback a silent-audio notice describes) passes `signal`: aborting it
  dismisses the toast and disarms its action. No toast reports a
  non-event (the EPG being up to date). A failure the import panel already reports (a source's error row
  with Retry) gets no toast; `EpgService` toasts only when the bridge call
  itself fails, a programme lookup errors, or the runtime imports without
  reporting progress (`supportsProgress` false: no row can carry the
  failure), always with the translated generic message.

## Forms

Every `<mat-form-field>` is outlined with a dynamic subscript. A component
that renders one adds `providers: [provideFormFieldDefaults()]`
(`@iptvnator/ui/components/form-field-defaults`); the root injector does not
provide the defaults, because the token import there would load Material's
form field and `@angular/forms` on startup. `pnpm run
ui:form-field-defaults:validate` (in CI) reports a missing provider.

Outlined labels use `--app-muted-color` at rest and on hover, and
`--app-selection-text-color` on focus. Measure small text against the actual
raised field fill, including alpha compositing; the surrounding dialog surface
alone does not prove 4.5:1 contrast. Keep the kit's field shape and fill unchanged.

A `mat-select` belongs inside a form. Its option panel is styled once in
`m3-theme.scss` to match the kit menu (a bordered 10px panel, 36px rows at
13px, the chosen row on the list-selection tokens). A picker in a toolbar is
not a select: it is a `mat-flat-button` with the `secondary-button` mixin and
a trailing `expand_more` chevron (`iconPositionEnd`, `trigger-chevron`) that
opens a `mat-menu`, as the Sources sort, the catalog Refine button, the
programme guide's scope and the season dropdown do. Its label shows the
current value where there is one; when the visible label is only the value,
the accessible name adds what it picks ("Channels shown: Favorites"). An
active picker (refinements applied) takes the selected-row tint. A panel
header's icon actions use `ghost-icon-button`, as the category panel's
search and sort do; the channel lists' headers (All channels, the groups
rail and its channel header) take it through `list-header-action` in
`_channel-list-layout.scss`, at the categories header's 28px, and the
favorites and recent page header at 32px beside its segmented toggles. That
header is one row at every desktop window size: when the pane narrows, the
source switch drops to its icons (names stay as tooltips and for screen
readers), then a long title is cut; only phone-wide panes give the toggles
their own row. In a row of filter chips (the VOD sources popover) the
picker is a chip with the same chevron, so the row keeps one height; the
language filter there opens a radio menu instead of a native `<select>`.

`pnpm run ui:kit-controls:validate` (CI) holds these roles in every runtime
template: no raised, tonal or fab button, an outlined one only with
`app-destructive-button` (both spellings: `mat-stroked-button` and
`matButton="outlined"`, `mat-fab` and `matFab`), no `color` on a Material element (the mixins set
the look, not an M3 palette role), no native `<select>`, and no `mat-select`
outside a `mat-form-field`. A file that keeps a finding is listed in
`ALLOWED` in `tools/nx/check-kit-controls.mjs` with its reason; an entry that
no longer matches fails too.

A single choice among a few options shown side by side is the kit's
segmented control: a 1px-bordered track with 2px padding and a 10px radius,
8px segments, no dividers, the chosen segment filled and in the heading
colour. `segmented-control($height, $icon-size, $segment-width)` dresses a
`mat-button-toggle-group` (the favorites and recent content and scope
toggles, the list/grid switch, the playlist switcher's type filter);
`segmented-track` and `segment` build it from plain buttons that are tabs
(the season tabs). In a header row use 26px segments, so the control is
32px tall like a small button. Unchosen labels use the body colour; the
muted colour reads about 2.9:1 on the track. The settings rows' segmented
choices (cover size, guide layout) are the same track built from plain
buttons.

Custom button-based radio choices use `appRadioGroup` and
`[appRadioOption]="selected"` from the narrow
`@iptvnator/ui/components/radio-group` entry point. The behaviour
keeps one tab stop on the current enabled choice, selects with wrapping arrow
keys (horizontal order follows RTL), and supports Home/End. External changes,
including settings Discard, update that tab stop. Keep labels on the group
and let the directives own radio roles, checked state and tab indices.

The add-source dialog opens on one paste field (`app-auto-import`), not on a
choice of method. Whatever the user pastes (a playlist link, a provider's
whole message, playlist text) is recognized locally and shown as a card with
the source type, the values found (a password only as dots) and a name that
can be edited in place. Nothing is sent while the user types or pastes.

- **Add source** runs the check the source's own form would run (the Xtream
  connection test, Stalker portal discovery, the playlist download) and
  closes the dialog when it passes. A refusal stays on the card as a
  `role="alert"` line, with "Edit details" (the form, prefilled) and, for an
  Xtream account only, "Add anyway". The quick path never falls back from
  HTTPS to HTTP on its own; that choice lives in the Xtream form.
- **One source in several forms** is a radio group of cards
  (`appRadioGroup`); the picked card is filled, the others are dimmed, and
  only the picked one is added. An Xtream playlist link is one source the
  detector offers twice (the account and the plain playlist), so its note
  reads "This link can be added in two ways" and carries no confidence badge.
- **A list of sources** (`app-source-list`) is a checklist below the field.
  A row holds a checkbox, the source type, the name it will be stored under
  and the account or address; a password never shows. The main button is
  "Check N sources", the secondary one "Add without checking". The verdict
  stands at the end of the row in the status colour and always in words, and
  under the name in a narrow dialog. Rows that did not pass lose their tick,
  "Add N sources" takes the rest, and the dialog stays open on the result:
  what was added, what was not and why, "Copy these lines", "Add more",
  "Done". Sources the user already has are dimmed rows without a checkbox.
  No source is opened. The footer (`app-source-list-actions`) hands the focus
  to the button that replaces the pressed one. Rules of the check itself are in
  the [M3U module](m3u-playlist-module.md#adding-a-list-of-sources).
- **Other ways in** sit under the field as small secondary buttons with
  icons (`.apd-way`), the ones the welcome screen offers the three types
  with: "Choose or drop a playlist file" and "Fill in by hand". A file
  dropped anywhere on the paste view goes to the file form; a `.txt` file is
  read into the field like a paste.
- **The manual view** has a back link to the paste field ("Paste a link or
  message instead", the paste is kept) and the three source types as one
  segmented row of radios (`.apd-kinds`): M3U playlist, Xtream account,
  Stalker portal. The M3U form offers its other two ways (link, file, text)
  as ghost buttons (`.apd-action`), never a second row of tiles. Per-form drafts survive switching
  within the open dialog; closing it clears them, including credentials and
  files. No form has a Clear button: emptying a field is enough.
- Entry points that already know the type (the welcome cards, a file opened
  by the OS) open the matching form directly. `add-source-forms.e2e.ts` and
  `source-form-polish.e2e.ts` in `web-e2e` cover both views.

The add-source forms (M3U URL, Xtream, Stalker) and the edit dialog share one
vocabulary, so a field reads the same wherever it appears:

- **Name.** The source name is labelled "Playlist title"
  (`HOME.XTREAM_PLAYLIST.TITLE`) in every add form. Every add form submits
  with "Add playlist" (`HOME.URL_UPLOAD.ADD_PLAYLIST`).
- **Passwords.** A password input is masked and has a `mat-icon-button`
  suffix with `PasswordVisibilityToggleDirective`
  (`@iptvnator/ui/components/password-visibility-toggle`). The input binds
  `[type]="toggle.inputType()"`; the button keeps one translated label
  ("Show password", `HOME.SHOW_PASSWORD`) and exposes its state through
  `aria-pressed`, as an ARIA toggle button does.
- **URLs.** A URL field has a neutral hint where the format is not
  obvious, and its own error (`app-field`'s `hint` and `error`). Never
  borrow another field's message.
- **Feedback.** While the dialog stays open, a check or refusal is shown
  inline under the URL field in a `role="status"` paragraph. The message is
  translated in the template and cleared by any edit. Use a snackbar only for
  outcomes that close the dialog. `add-source-forms.e2e.ts` in `web-e2e`
  covers the shared labels, the toggle and the URL errors.

### Compact field

The maintainer chose `app-field` over a denser `mat-form-field` (December
2026). Every text input and textarea in the app uses it: the source
dialogs, every Settings section and Settings dialog, the favorites dialogs,
EPG mapping, TMDB match, both PIN dialogs and the server sign-in page. A
`mat-form-field` remains only around a `mat-select`.

- `app-field` with `appFieldControl` on a native `<input>` or `<textarea>`
  (`@iptvnator/ui/components/form-field`). `formControlName`,
  `[formControl]` and `ngModel` bind the native element directly; there is
  no ControlValueAccessor. Inputs: `label`, `hint`, `error`, and
  `errorTestId` (a `data-test-id` on the error message, for E2E specs that
  read it). Slots: `appFieldPrefix` and `appFieldSuffix` inside the box (the
  password toggle as a `mat-icon-button`, a Browse `mat-button`, a loading
  spinner; a decorative `mat-icon` prefix such as a search magnifier is drawn
  at 18px in the muted colour).
- The label sits above a 36px box (44px with 16px text on a coarse
  pointer, so iOS does not zoom); a textarea starts at about four lines and
  resizes vertically. Hint or error sit 4px under the box.
- Accessibility replaces what `mat-form-field` did: the label's `for`,
  `aria-describedby` with the hint or the error, `aria-invalid`,
  `aria-required` and an `aria-hidden` required marker, and a polite live
  region for the message. The error shows when the injected Material
  `ErrorStateMatcher` says so, as in `mat-form-field`: by default invalid
  and touched, or its form submitted; Settings provides a per-field policy.
  As with `matInput`, `[errorStateMatcher]` on the control overrides it for
  that control, where the error comes from a save or a refused PIN rather
  than a validator (the favorites name dialogs, the parental-lock PIN, the
  Settings profile dialog, the profile PIN dialog).
  A disabled control dims the label and box only; its hint or error keeps
  full contrast (the PIN cooldown message is read while the input is off).
- No fill; the boundary is `--app-muted-color` at 78%, which
  `m3-theme.spec.ts` holds at 3:1 on dialog, card and content surfaces in
  every preset. Focus rings the box with `--app-focus-ring`.
- A `mat-select` keeps its behaviour: put its `mat-form-field` inside
  `app-field` and bind `[aria-labelledby]="field.labelId"` on the select.
- `labelHidden` keeps the label as the control's accessible name but hides
  it, where the row already shows the same text: a Settings row title next
  to its select, text field or full-width textarea, or a repeated list row
  such as an EPG source URL. The hidden label repeats the row title's text,
  so voice control finds the field by what the screen shows; extra
  guidance, such as the port range, goes in the hint. A second control in a
  row keeps its label visible. Settings row controls set
  `class="settings-select"` (220px) or `settings-text-field` (280px) on the
  `app-field`; Settings dialogs keep visible labels.
- A placeholder is never the label. Use one for a format example (EPG URL,
  player arguments) or to say what an empty value does (an mpv path reads
  "Detected automatically"); leave it out where it would only repeat the
  label.
- A PIN or other short numeric code adds `class="app-field--pin"`: larger,
  centred digits with wide letter spacing, so masked dots stay countable.
  The input keeps its own `type="password"`, `inputmode="numeric"`,
  `maxlength` and `autocomplete`.
- Short related fields share a row in `.app-field-row` (two columns of at
  least 14rem, one column when narrower).
- The label names the field; a placeholder never repeats it or gives an
  instruction, because it vanishes on the first keystroke. A placeholder is
  an example value (`For example, Sports`, `https://provider.example/playlist.m3u8`,
  a user-agent string) or what an empty field falls back to. Anything the
  user must know goes in the hint. Leave it out on secrets (passwords,
  PINs, tokens, API keys), read-only fields, and fields whose hint already
  shows an example (Xtream server URL, MAC address, hex device IDs). Sample
  URLs use reserved example domains; translatable words go through i18n.

`pnpm run ui:text-fields:validate` (CI) is a ratchet on the
`mat-form-field`s left in runtime templates that wrap no `mat-select`. Each
file may keep at most its count in `tools/nx/text-form-fields-baseline.json`;
a new file or a higher count fails. Counts only go down: a migration that
leaves an entry above the file's count fails too, until
`pnpm run ui:text-fields:update` lowers (or drops) it in the same change.
CI also compares the baseline with the pull request's base, so an entry
cannot be raised or added. The baseline has been empty since the Settings
migration, so any new Material text field fails.

## Translated Text

The UI language can change while views stay mounted: Settings → Language
switches it at runtime, and on a cold start the translation file can arrive
after the first render. Text on screen must follow the current language:

- Keep translation keys, not translated strings, in stores, services and
  data models. When the app adds an entry to provider data, give it a
  `labelKey` that the view renders with `| translate` and leave its provider
  name empty. The Stalker every-item genre is an example.
- Prefer `| translate` in the template. A `computed` that calls
  `TranslateService.instant` must also read `injectTranslationTick()` from
  `@iptvnator/services`. It ticks on the three events the translate pipe
  listens to: `onLangChange`, `onDefaultLangChange` and
  `onTranslationChange`. `onLangChange` alone is not enough. A start-up
  without a saved language never calls `use()`, so only
  `onDefaultLangChange` fires when the dictionary lands, and the computed
  would keep showing raw keys. Without any tick, the computed keeps the
  language it first ran in. State factories such as `createSeriesHeroState`
  and `createVodDetailsHeroState` take the tick as `language`.
- `instant` is fine at event time, for snackbar, dialog and confirm text.

## Terminology And Copy

English (`apps/web/src/assets/i18n/en.json`) is the source text, and the
other locales follow its meaning. Use these nouns in UI copy, tooltips and
ARIA labels:

| Term | Meaning | Use it when |
| --- | --- | --- |
| source | Any configured entry: an M3U playlist, an Xtream account or a Stalker portal | The text applies to every type: "Add source", "Remove source", "Search all sources", "This source" |
| M3U playlist | An M3U/M3U8 file, URL or pasted text | Only M3U behavior is meant: URL fetch, file refresh, `url-tvg`, export as M3U |
| Xtream account | An Xtream Codes server plus username and password | Only Xtream is meant: account refresh, "Xtream accounts" filter |
| Stalker portal | A Stalker/Ministra portal URL plus MAC address | Only Stalker is meant: portal URL, MAC, device IDs |
| provider | The company that sells or runs the service behind a source | Its data, guide, DRM or support: "ask your provider". Never the configured entry |
| favorite | An item the user starred (US spelling, as in en) | "Favorites", "Add to favorites"; "Global favorites" for all sources |
| recently viewed | The watch history collection | The rail, page and clear dialogs; the dashboard rail "Recently watched" is the only exception |
| catch-up | Replaying a past programme from the source's archive | "EPG & catch-up"; "archive" names the server-side storage, not the feature |

Translation keys keep their historical names (`HOME.PLAYLISTS.*`,
`*_PLAYLIST*`, `PORTALS.*`) even when the English text says "source". Do not
rename a key only to match its text.

Do not use the em dash (`—`) or a double hyphen (`--`) in UI strings,
release notes or documentation prose. It reads as generated text. Use a
comma, a full stop, a colon or "and"/"then", or split the sentence in two:
"Connect a source, then enjoy live TV", not "Connect a source — then
enjoy live TV". The en dash stays for ranges (`10:00–11:30`). Translations
follow the same rule and keep a dash only where their grammar needs one.
Older strings that still carry an em dash are rewritten when they are
touched.

Write UI strings in sentence case: capitalize the first word and proper nouns
only. This covers buttons, menu items, headings, dialog titles, settings rows,
tab labels, tooltips and ARIA labels. Keep these capitalized:

- product and format names: IPTVnator, Xtream, Xtream Codes, Stalker,
  Ministra, M3U, EPG, XMLTV, TMDB, MPV, VLC, IINA, YouTube;
- keyboard keys: Esc, Enter, Space, Ctrl/Cmd+K;
- names of other UI places, written as they appear there: "Go to Sources",
  "Hide from Continue watching", "Settings → Server";
- theme names, which are proper names: "Night Owl".

A locale follows its own language's capitalization rules. Fix casing in a
locale only where it copied English Title Case.

## Source Type Icons

`SOURCE_TYPE_ICONS` in `@iptvnator/shared/interfaces` is the only source of
source-type icons: Xtream `cloud`, Stalker `cast`, the M3U family
`playlist_play`, and per playlist `link` (URL), `description` (local file or
text) and `subject` (pasted text in the add flow). Use
`getPlaylistSourceIcon()` for a stored source. An icon never stands for two
source types, and the Dashboard rail icon is never a source-type icon.

## Empty, Error And Offline States

The default for pages, panes, lists, panels and dialog lists with nothing to show is
`app-state-view` (`@iptvnator/ui/state`, UI-44), in the dialog header's
vocabulary: a 48px (page) or 40px (panel) icon tile, a heading in the heading
ink, one short description and at most two actions, the first an accent
button. The entrance is a 160 ms fade that reduced motion turns off.

- `variant`: `empty` (nothing added or loaded yet), `no-results` (a search
  or filter matched nothing), `error` (loading failed; warning tile,
  `role="alert"`) or `offline` (the source or network is unreachable, or the
  runtime lacks the feature; neutral tile). Each has a default icon.
- `size`: `page` for a route or main pane, `panel` for a sidebar, list
  column, drawer or dialog body (smaller tile, type and buttons).
- An `error` or `offline` state whose caller can load again sets `retryable`
  and handles `retry`: Retry then leads. The Stalker category list, the
  catalog, search, the Xtream content gate and the EPG timeline all do.
- `headingLevel` is 2 by default in both sizes, which never skips a level
  under the screen's `<h1>`. Pass 3 or 4 below a section heading, and 1 only
  where the state is the whole screen and nothing else names it.
- A compact `mascot` can replace the tile in an empty favorites folder,
  season or programme timeline, or when a panel filter finds nothing. The
  drawing is decorative, uses `--app-state-view-mascot-size` and respects
  the same visibility setting as the tile in short panes.
- `appStateIcon` replaces the tile and takes precedence. The default slot
  takes extra content under the actions (source-type links, the source
  error's Home and Delete). A host that must fit a short area sets
  `--app-state-view-padding`, `--app-state-view-gap` or
  `--app-state-view-icon-display` on the element, as the inline EPG panel
  does.
- Thin adapters keep their own APIs on top of it: `app-portal-empty-state`
  (live prompts), `app-playlist-error-view` (a source that cannot load, with
  its settings, Home and Delete) and `app-epg-timeline-empty-state` (EPG
  reasons).

Full pages that have room for a signal scene can use the Standby Screen
below. Source failures with a known signal use the Source Signal Screen.

`pnpm run ui:states:validate` (CI) counts the bespoke empty blocks left in
templates, outermost elements whose static class names an `empty` or
`no-results` block, against `tools/nx/state-blocks-baseline.json`, where
each remaining file records why it stays bespoke. Counts only go down
(`pnpm run ui:states:update` lowers them). Classes on `app-state-view` are
hooks and do not count.

### Standby Screen

The first-run welcome and selected empty pages share `app-standby-view`
(`@iptvnator/ui/state`). The mascot stands in the lower right corner,
signal waves leave its antennas, and a block on the left carries a plate,
the heading, one description and the host's content.

- The screen lives in the app theme. The glow, the test-card grid, the
  waves and the lamp take `--app-selection-color`; the copy takes the
  heading and body ink; surfaces are fills, never outlines. The mascot is a
  picture and keeps its own teal in every theme.
- One drawing per screen (`StandbyMascot`): `welcome` waves an open palm on
  the dashboard, `sources` holds an antenna plug on Sources, `favorites`
  hugs a heart on an empty Favorites page and `history` reads a journal on
  an empty Recently viewed page. Each is a square WebP under
  `assets/images/mascot/`, standing on its bottom edge; the points the
  waves and wires use are recorded beside it in `standby-art.ts`.
- Search starts with `search` and switches to `no-results` after a miss.
  Explore, Sports and Downloads also use `no-results` for a filter miss.
  Discover and Explore share `tmdb-off`. Downloads, Sports, Recently added,
  category selection, hidden channels and offline profiles each have
  their own drawing. Keep the page's heading level and recovery actions.
- Favorites and Recently viewed with nothing saved (no item, folder or
  search, and no narrower scope to widen) are one standby screen below the
  page header, with "Back to dashboard"; without any source the same
  drawing names the page and offers "Add source". The two drawings carry a
  motif above the mascot where the pane is tall enough (560px): a blank
  card whose heart pops and lights every 7 s, or a time scale running under
  a fixed playhead while cards fill their progress bars. In an empty
  playlist scope, Favorites uses the same standby view across the content
  pane, with the welcome screen’s smaller mascot and no channel list or
  sidebar toggle. It offers "All sources"
  only when favorites exist elsewhere. Recently viewed keeps its plain
  empty state and "All sources" action.
- Dashboard: the block sits on the bottom edge with the paste field and one
  line of small buttons, one per source type ("Or choose a source type").
  It carries no feature list: the description already says what the app
  plays, and the screen has one task. Its mascot is a size smaller (420px
  at most, through `--standby-mascot-max`, `-share` and `-rise`) and its
  waves stop short of the copy. Sources: the
  block is centred, with the paste field and one filled card per source
  type; the page has no other heading, so the screen's is the `<h1>`.
- Narrow panes (below the 900px the mascot needs beside the copy): a
  bottom-aligned block gets a small mascot on top of it, at most 280px, in
  the room left above the copy. It takes only leftover room, so a pane as
  tall as its copy shows none, and under 160px of room (a landscape phone)
  the figure is not drawn. Centred and top-aligned blocks stay without one.
  `standby-narrow.e2e.ts` covers it.
- The paste field (`app-welcome-paste`) takes a playlist link or the whole
  message a provider sent. It names the source it recognizes as the user
  types (the add-source dialog's detection, run locally), and its accent
  action reads "Continue": the add-source dialog opens on its paste view
  with the text in place and the recognized source as a card, for the user
  to check and add. Empty, the action is the old "Add source" and opens the
  dialog on its empty paste field.
- A projected card marked `data-standby-wire` gets a dotted signal wire to
  the plug of the drawing; the wire of the hovered or focused card lights
  up. Wires are measured from the layout and redrawn on resize, and are not
  drawn when a card reaches within 72px of the plug.
- Motion is the waves (one ring crosses in 14 s), the wires and the lamp.
  All three move in steps, about 24 repaints a second, pause while the
  document is hidden and stop under reduced motion, where the rings rest as
  still circles.
- The mascot, waves and wires show only where the pane is wider than 900px
  and the window taller than the `compact` height step; below that the
  screen is the block alone, and it scrolls.
- Compact places use the same vocabulary without the block. A player pane
  waiting for a channel renders `app-standby-panel`: heading and hint in
  the top corner, the `player` mascot peeking over the bottom edge with
  slow waves, and text only in a pane under 420 × 280px. Before anything is
  saved, the dashboard ends with a Favorites strip: the rail heading, one
  hint and blank cards whose hearts light in turn; no mascot, since it sits
  among other rails. It comes last because it appears only after favorites
  load, and there it moves no rail already on screen (the launch journey
  guards layout shift).

- **A drawing that fails to load is dropped.** `app-standby-view` removes the
  mascot image on its `error` event (offline, server away) and keeps the waves
  and the copy; `app-state-view` falls back to its icon tile. Never leave the
  browser's broken-image box on screen.
- **No sources in the source switcher.** With zero sources the popover hides
  its search field and footer and shows a panel `app-state-view` ("No sources
  yet") whose action opens Add source and takes the focus; "Nothing found" is
  only for a search or filter without matches.

### Source Signal Screen

A source whose server fails is not an empty list: the whole catalog is gone.
`app-playlist-error-view` with a `signal` renders `app-source-signal-view`
(`@iptvnator/portal/shared/ui`). The content area becomes a broken TV
picture and a lower-third block carries the copy. Each signal selects a
matching mascot drawing from `assets/images/mascot/<signal>.webp`.

| Cause (Xtream block reason)      | `signal`       | Picture                | Plate        |
| -------------------------------- | -------------- | ---------------------- | ------------ |
| Server unreachable (unavailable) | `no-signal`    | live static, slow roll | No signal    |
| Account expired                  | `off-air`      | dim test card          | Off air      |
| Login refused or inactive        | `scrambled`    | sliding lines          | Scrambled    |
| Server answered with an error    | `interference` | static with tears      | Interference |

- The stage is fixed dark in every theme, like the player: it is a picture,
  not app chrome. Copy uses heading and body ink pinned on the host.
- Copy: the plate (status lamp, plate, source name), a heading that names
  the source ("Demo isn't answering"), one description saying what to do,
  and one note of facts: the next automatic retry or the expiry date.
- Actions: the fix leads as the accent button. Unreachable and error lead
  with Retry; expired and refused lead with Update login, then Check again.
  Switch source appears while the header switcher is on screen; Home and
  Delete move to the "More actions" menu.
- An unreachable source retries by itself after 30 s, 60 s, 120 s, then every
  5 min, with the countdown in the note; a catalog that loads resets it.
- The category column is hidden (icon rail and header stay), because it has
  nothing to list; the header drops its sidebar toggle.
- Canvas frames are drawn at 240x134 and scaled with pixelated rendering,
  outside Angular: 24 fps (8 for the test card), paused while the document
  is hidden, one still frame under reduced motion. The mascot hides below
  the `laptop` width or the `compact` height step.
- A cancelled import and an oversized catalog are not the source failing:
  they keep the plain `app-state-view`.

### Spinner scale

Spinners use one of three diameters, `SPINNER_DIAMETERS` in
`@iptvnator/ui/state`: 16 (`sm`, inside a button, chip, row or line of
text), 24 (`md`, a list footer, dialog section or panel) or 40 (`lg`, a page
or main pane with nothing else to show). The same check rejects any other
diameter, and Material's 100px default.

## Icon Names

`<mat-icon>` draws its text through the ligatures of the Material Icons font
from `material-design-icons-iconfont`. `apps/web/src/styles.scss` declares the
face and the `.material-icons` class itself; the package stylesheet is not
imported, because its per-icon class rules (about 113 KB) are never used.
The font renders a name it does not know as plain text, so pick names from its
`dist/fonts/MaterialIcons-Regular.json` codepoints file: newer Material Symbols
names such as `file_off` or `arrow_outward` are not in it.
`pnpm run styles:icon-ligatures:validate` (CI) checks static `<mat-icon>` text,
the string results of its bindings, `icon` / `*Icon` inputs, and TypeScript
values named `icon`, `*Icon`, `*_ICON`, `*Icons` or `*_ICONS`. Name a member
that feeds an icon that way, so the check can see its values.

## Favourite And Rating Glyphs

The heart means favourite and the star means rating, everywhere. Take both
from `APP_ICONS` in `@iptvnator/ui/components/app-icons` (also exported from
`@iptvnator/ui/components`): `favorite` / `favoriteOutline` for favourite
toggles, rail and command entries, collection headers and empty states;
`rating` / `ratingOutline` for TMDB and provider scores and the rating filter.
A toggle shows the filled heart when on and the outline when off; use
`favoriteIcon(isFavorite)` rather than repeating the ternary.
`pnpm run ui:favorite-glyph:validate` (CI) rejects star and heart ligatures
written anywhere else and checks that the registry keeps each meaning on its
glyph family. It reads the same static names as the icon-name check above.

## Icon-Only Buttons

A `<button>` whose only content is a `<mat-icon>` needs an accessible name:
the ligature text is hidden from assistive technology, and a `matTooltip`
only adds a description that appears on hover or focus. Give it a translated
`aria-label`, usually `[attr.aria-label]` bound to the same key as its
tooltip, or `aria-labelledby`. A toggle keeps one label and reports its state
with `aria-pressed` (the channel row's heart is "Favorite", pressed or not),
as the password visibility toggle does; its tooltip may still name the next
action. `pnpm run a11y:icon-buttons:validate` (CI) checks `.html` and inline
templates, looking through control flow, `ng-container` and spinners; content
it cannot see into (`ng-content`, another component, an image) counts as
named, and text under `aria-hidden="true"` never does.
`icon-button-names.e2e.ts` in `web-e2e` runs axe's `button-name` rule
on a channel list, the channel details dialog, Sources, the playlist info
dialog and an Xtream search.

### Label in name and target size

- A control that shows text has that text in its accessible name (WCAG
  2.5.3), so speech input can address it. Prefer no `aria-label` at all; when
  one adds context, it contains the visible text in the same order and not in
  parentheses, which speech input and axe ignore ("Open command palette, ⌘K").
- A pointer target is at least 24 × 24px (WCAG 2.5.8). A control drawn
  smaller includes `hit-area.min-target` (`libs/ui/styles/_hit-area.scss`),
  which grows the target and not the look. Its container must not clip it:
  `app-meta-chip` clips the inline axis only.

- On a touch screen (`pointer: coarse`) the target is 44px. Icon buttons get
  Material's touch target back from one global rule (`controls.touch-targets`
  in `apps/web/src/styles.scss`), other small controls include
  `hit-area.touch-target`, and `nav-item` rows are 44px tall. The look does
  not change, and a mouse keeps the tight targets. A neighbour or a clipping
  container still limits the target on that side: a row of adjacent 28px
  icons shares the overlap.

`control-names-and-targets.e2e.ts` in `web-e2e` checks both on the header, a
catalog page and the detail hero's links.
`touch-targets.e2e.ts` checks the touch targets on a tablet viewport.

## Phone Layout

`640px` is the phone breakpoint, the `phone` step of the breakpoint map. Use
`@include bp.width-below(phone)` (`PHONE_VIEWPORT_QUERY` in TypeScript)
rather than inventing a nearby value: several surfaces cooperate at this
width, and a component that picks `599px` leaves a band where the shell has
already stacked but the component has not.

### Rails become rows, stacks, or drawers

- The workspace shell rail turns into a horizontal top bar. Everything inside
  it has to opt into the row direction — a nested list that keeps
  `flex-direction: column` stacks its links out of the bar and over the header.
  The bar scrolls sideways once a portal contributes its sections, and the
  settings link is `position: sticky` so it never scrolls out of reach, with
  the server status and profile switcher buttons beside it (all 44px, 375px
  fits). In standalone mode, the inset for the status bar sits above the 52px
  scroller.
- On a touch phone (`phone` width and `pointer: coarse`) that top bar is
  hidden and `app-workspace-shell-tab-bar` takes its place at the bottom:
  Dashboard, up to three sections of the open source (the collections when no
  source is open) and More, which keeps every other rail destination, Add
  source, profiles, the server status and Settings. The header is then the
  only row above the content, 48px, with Back and the drawer toggle sharing
  one slot. A narrow window with a mouse keeps the top bar. The tab bar
  carries no tooltips (`MatTooltip` pins `touch-action: none` on touch).
  More opens a `MatBottomSheet`, not a menu: full width, rows 52px tall,
  groups split by a hairline, no arrow to the trigger. The sheet frame is
  themed once in `m3-theme.scss`.
- On a touch tablet (wider than `phone`, taller than the `compact` height
  step, `pointer: coarse`) the rail names every icon below it, since touch
  never shows the tooltips: `touchRailLabels()` renders the labels (no
  hidden copy elsewhere) and the shell widens the rail column from 60px to
  72px under the same query. Labels are the link's own name in at most two
  lines, with the tab bar's short name where one exists
  (`railShortLabelKey`). The profile avatar and the server status keep
  their icon alone. A phone on its side keeps the icon rail: taller links
  would not fit its height.
- A window too short for every rail link (the 600px minimum with a Stalker
  source and the four Labs pages needs 737px) moves links into a "More"
  menu (`data-test-id="rail-overflow"`, `rail-overflow.ts`) instead of
  scrolling them out of sight: only as many as needed, never a lone one,
  the Labs pages first from the last one (`PortalRailLink.yields`), then
  the source's tools. Dashboard, Sources, search, favorites, recent and the
  source's sections never move. The trigger is marked while the page on
  screen is one of the menu's. The count is measured after render and on
  resize, with 8px of hysteresis. The footer (server, profile, settings) is
  sticky, so where the menu cannot take enough the links scroll under it
  and settings stay in reach. Not on a phone, whose rail is the top bar.
  `rail-overflow.e2e.ts` covers it.
- The tab bar owns the bottom edge. `index.html` asks for
  `viewport-fit=cover`, without which iOS reports every
  `env(safe-area-inset-*)` as 0: the bar pads itself by the bottom inset
  (home indicator, rounded corners) and `body` by the side insets. Pages
  above the bar do not add the bottom inset again. `styles.scss` publishes
  `--app-tab-bar-height` on touch phones; toasts and the update card add it
  to their bottom offset, so nothing floats on the bar.
- The programme guide keeps its grid on a phone but gives it the room: the
  channel column is 132px instead of 232px (`epgGuideChannelColumnPx()`, a signal
  on the phone query that the scroll maths read too) and drops the channel
  number. With `pointer: coarse` the key legend and the `Esc` label are
  hidden, and on a touch phone the zoom slider too.
  On a touch phone the toolbar is three rows at most: the channel filter and
  the programme search share the last one (the toolbar's spacer is the line
  break before them), and the "Only with EPG" switch shows its label, which
  no tooltip can supply there. A channel name takes up to two lines, and the
  line with the programme on air, which the grid shows beside it, is dropped
  except for "Playing".
- Keyboard hints are for keyboards: with `pointer: coarse`, at any width, the
  header's palette trigger shows its bolt icon in place of the shortcut label
  (`command-trigger-as-icon`), and the source switcher and the command palette
  drop their key legends. New key legends follow the same query.
- The programme guide's buttons use `view_timeline`; `grid_view` stays with the
  grid view switch and multiview, which stand beside them.
- In narrow catalog panes, Refine shares a row with the category title and
  count. Sort and filter chips wrap below when present.
  The chips share one 32px height, whether a chip is a plain label (sort) or
  a removable Material button.
- The "All channels" overview of a live source opens as a list on a phone
  and lists that view first in its toggle (`restoreLiveOverviewViewMode`,
  `liveOverviewViewModes`); a saved choice wins on any screen.
- The shell context panel (categories, filters, settings sections) is an
  off-canvas drawer: hidden by default so the route content owns the full
  pane, opened from a toggle in the workspace header, closed by selection,
  backdrop tap, Escape, or any navigation. State lives in
  `WorkspaceShellContextDrawerService` (root-provided from
  `@iptvnator/workspace/shell/util` — see below for why); the
  panels call `close()` after selections that do not navigate — a
  NavigationEnd listener alone misses Stalker ITV/radio categories, settings
  sections, sources filters, and collection filters. The drawer positioning
  is `position: fixed` on the sidebar host, which also removes it from the
  shell grid, so the phone `workspace-body` stays single-pane. The drawer is
  modal for keyboard and screen-reader users: `CdkTrapFocus` captures and
  contains Tab focus while open, the shell marks the rail, header, content,
  and playback footer `inert` (a focus trap alone does not stop a screen
  reader's virtual cursor from activating obscured controls), the panel
  itself is the initial focus target (`tabindex="-1"` + `cdkFocusInitial`,
  so capture still works when a category list is loading or empty and
  renders no focusable rows), and the shell restores focus to the header
  toggle on close — deferred one tick, because the toggle is inside the
  inert header and `focus()` on a still-inert element is silently ignored.
  The service closes the drawer when the viewport leaves the phone
  breakpoint so the trap and inert state can never hold the in-flow desktop
  layout. While open, the shell consumes Escape (downstream consumers —
  the inline player's close handler, the shared controls shortcuts — check
  `defaultPrevented`, so one keypress cannot close both the drawer and the
  obscured player) and suppresses workspace-level shortcuts (Ctrl/Cmd+F
  global search, Ctrl/Cmd+K command palette, Ctrl/Cmd+R global recent, the
  `?` shortcuts dialog, the Back chord and the other Back gestures — dialogs
  must not stack a second focus trap on the modal drawer, and navigation must
  not act behind it), and document-level
  shortcuts owned by routed content (shared controls, Embedded MPV legacy
  dock, radio audio player, the live layouts' Ctrl/Cmd+B sidebar toggle,
  the M3U player's digit-key channel switching and sidebar toggle) opt out
  on their own by checking for an `inert` ancestor, since `inert` does not
  silence document-level listeners. Any NEW document-level key listener on
  routed content must apply the same `closest('[inert]')` guard. The service is root-provided
  from `@iptvnator/workspace/shell/util` so consumers outside the shell's
  element injector (AppComponent's Ctrl/Cmd+R handler) can observe it
  without pulling the lazy shell chunk into the eager bundle. The shell
  also registers the open drawer with
  `EmbeddedMpvOverlayVisibilityService.acquireExternalModalSurface()`:
  the native-view video surface is composited outside DOM stacking and
  would paint straight over the drawer regardless of z-index. The drawer carries its own phone-only close
  button: touch screen-reader users have no hardware Escape and cannot
  reach the inert header toggle or the aria-hidden backdrop, so the
  trapped surface itself must offer dismissal even when its list is
  loading or empty. The button takes no row of its own: it is visually
  hidden until it has keyboard focus, then shows over the drawer's top
  corner. Sighted touch users tap beside the drawer, and the panel
  title starts at the top.
  The toggle's label is variant-aware — categories, filters, or settings
  sections — because a fixed label would misdescribe two of the three.
- Other side rails stack with the content instead of beside it, and the
  player goes on top: the live-layout channel sidebar (Xtream, Stalker, the
  Favorites and Recently viewed live tabs) and the M3U channel drawer sit
  under the player. The list is first in the DOM, so the host is a reversed
  column. On a portrait phone the live-layout player is exactly 16:9 at full
  width (taller only adds black bars) and the list takes the rest; the guide
  panel under the player starts as its one-line strip until the viewer
  expands it (`createLiveEpgPanelState`). A landscape phone cannot afford
  16:9, so there the two panes share the height.

### Resizable rails need `!important`

`ResizableDirective` writes the persisted desktop width as an inline style, so
a phone rule must be `width: 100% !important` to win. Hide `.resize-handle` in
the same rule — dragging is meaningless at full width. Since there is no global
`border-box` reset, a full-width rail with its own padding also needs
`box-sizing: border-box` or it overflows the viewport.

### State the content's floor, not the list's ceiling

On routes that stack two lists with the player (live TV shows the categories
panel and the channel list), capping both lists still leaves the video a
sliver. Give the player container a `min-height` instead and let the lists
shrink into what is left.

### What to drop

Prefer removing a control over shrinking everything around it:

- Keyboard-only affordances — the `⌘K` badge, the shortcuts button.
- Counts and subtitles that a neighbouring control already states.

Never drop the only way back to a hidden surface. A collapse toggle that is
reachable by touch needs its restore affordance to be reachable too. For the
same reason the header's history Back yields to the context drawer toggle,
and Settings keeps the toggle beside its Back; only a detail page's Back,
whose list shows the toggle again, takes the toggle's slot.

## Typography

The app stack is `'Inter Variable', Inter, system-ui, sans-serif`
(`$app-font-stack` in `apps/web/src/m3-theme.scss`, read everywhere through
`--app-font-family`). Inter Variable covers Latin, Cyrillic and Greek, so a
channel name that mixes scripts renders in one face. `apps/web/src/styles.scss`
bundles it from `@fontsource-variable/inter` (one weight axis, 100–900), and
JetBrains Mono in 400 and 500 (its heavier faces would exceed the
initial-bytes ratchet). Font files never count toward initial bytes: the
browser fetches only the subsets the text on screen needs.

- Use only the weights 400, 500, 600 and 700: in `font-weight`, in the `font`
  shorthand, and in any custom property, Sass variable or token map that feeds
  one. Inter Variable can render any weight on its axis; the limit keeps the
  type scale to four steps. In a family with static faces (JetBrains Mono, or
  a local fallback) a weight between faces snaps to a neighbour, and 600 or
  more with no face of at least 600 gets Chromium's synthetic bold. CI runs
  `pnpm run styles:font-weights:validate`, which rejects any other value.
- JetBrains Mono text stays at 500 or lighter, also where it is a fallback
  behind `ui-monospace` (only macOS resolves that). The check enforces this in
  any rule that sets the family, directly or through a variable, or inherits
  it from an enclosing rule. A mixin's family and weights count where it is
  included, from its own stylesheet module or another one. It cannot see what
  a mono modifier class inherits from its base rule; set `font-weight: 500`
  there.
- Import a package's index or whole-weight CSS (`@fontsource-variable/inter/index.css`,
  `@fontsource/<family>/<weight>.css`). The single-script files such as
  `cyrillic-600.css` have no `unicode-range`, so a Cyrillic-only face would
  claim Latin glyphs too and send them to the next family.
- Set `font-family: var(--app-font-family)` rather than naming a face, so the
  stack changes in one place.
- `<html lang>` follows the UI language (`syncDocumentLanguage()` maps `by` to
  `be` and `zhtw` to `zh-TW`), so `hyphens`, `text-transform` (Turkish İ) and
  Han glyph fallback use the right locale.
- The web app gives text entry fields at least 16 CSS pixels in iOS WebKit
  through `apps/web/src/styles.scss`. This prevents focus from zooming the
  page while preserving the browser's pinch-to-zoom gesture.

Native navigation buttons inherit the app font family in `_nav-list.scss`,
then apply the shared 14px/500 normal and 600 selected roles. Category
consumers must not reset these with a later `font: inherit` shorthand. Different
content rows retain their own typography and density.

## Scales

`libs/ui/styles/_scales.scss` owns the web app's type, spacing, radius,
elevation and z-index scales. `custom-properties` emits them once on `html`
from `apps/web/src/styles.scss`; components read the custom properties and
never redeclare them. The TV app has its own scale (`apps/tv/src/tokens.css`)
and shares nothing with this one.

| Scale | Tokens | Values |
| --- | --- | --- |
| Type (rem) | `--app-text-2xs` … `--app-text-2xl` | 11, 12, 13, 14, 15, 18, 22px; 11px is the floor |
| Display | `--app-text-display-sm/md/lg` | 28, 36, 48px |
| Spacing | `--app-space-0-5` … `--app-space-12` | 4px base (`1` = 4px) plus 2, 6, 10px |
| Radius | `--app-radius-2xs` … `--app-radius-4xl`, `--app-radius-full` | 2, 4, 6, 8, 10, 12, 14, 16, 20, 999px |
| Elevation | `--app-elev-1` … `--app-elev-5` | media marks, card hover, menus, select/floating panels, sheets |
| Z layers | `--app-z-floating/drawer/overlay/popover/drop-target/window-controls` | 900, 950, 1000, 1200, 9999, 10000 |

- Type roles are mixins (`caption`, `label`, `body`, `title`,
  `section-title`, `heading`, `display`, `mono`); they set size and weight,
  and line height only when asked, so adopting one does not move a row.
- `--app-z-overlay` equals the CDK overlay container (1000): an in-page
  overlay ties with dialogs and menus and loses on DOM order. Only the hover
  popover, the window drop target and the frameless window controls sit
  above the CDK. Stacking inside a component keeps small local values.
- Rings and inset hairlines are borders, not elevation. The theme-tuned
  `--app-widget-shadow` and `--app-popover-shadow` stay with the palettes.
- Material shapes read the scale: dialogs `--app-radius-3xl`, menus, selects,
  form fields and toasts `--app-radius-lg`, menu items and options
  `--app-radius-sm`; the select and kit menu panels use `--app-elev-4`.
- Status hues: `--app-status-success`, `-warning`, `-danger`, `-info`,
  `-live` and `-expiry`, text-grade (4.5:1) on the mode's surfaces and on a
  10–16% tint of themselves. `status-light` and `status-dark` declare them;
  the palettes include the pair for their mode, so every preset (High
  Contrast included) inherits them, and an always-dark surface over video
  (the playback diagnostic panel) declares the `status-dark` values itself.
  `--app-danger-text` reads `--app-status-danger`. A status tint is
  `color-mix(in srgb, var(--app-status-…) <n>%, transparent)`.
- Text sizes read `--app-text-*`. A size between two steps takes the nearer
  one, and a tie rounds up (12.5px is `sm`, 13.5px is `md`). Sizes with no
  step (16px, 20px, `clamp()` heroes), `em` sizes and icon glyph sizes stay
  literal; the ratchet counts them. Sass size parameters (the kit's size map,
  `standard-panel-title`, the dashboard rail geometry) pass tokens too; a
  line box computed from one is a `calc()`.
- 11px is a hard floor: no literal `font-size`, nor the size in a `font`
  shorthand, may be below it. Dense labels (badges, kbd hints, EPG ticks) use
  `--app-text-2xs` and stay small through weight, case and colour.
- `pnpm run styles:scales:validate` fails on text below the floor, and counts
  the distinct literal font sizes, radii, z-index values and box-shadows
  outside the token files, failing if any count grows;
  `tools/nx/style-scales-baseline.json` only moves down
  (`pnpm run styles:scales:update` after removing literals).
- A separate app that renders `libs/ui` components declares the scales in its
  own global stylesheet (`apps/remote-control-web/src/styles.scss`).

### Breakpoints

`libs/ui/styles/_breakpoints.scss` names the viewport steps the layouts
switch at. `@media` cannot read custom properties, so they are Sass values;
`@iptvnator/ui/breakpoints` (`libs/ui/breakpoints`) carries the same numbers
for `matchMedia`, and its spec fails when the two files disagree.

| Step | Width | Where the layout changes |
| --- | --- | --- |
| `phone-sm` | 480px | small phones: action rows stack, dialogs drop side padding |
| `phone` | 640px | the phone layout (see Phone Layout) |
| `compact` | 720px | narrow windows and tablets: rails and toolbars tighten |
| `tablet` | 800px | detail pages and catalog panes drop to one column |
| `laptop` | 960px | the header yields room to the search field (window minimum 720×500) |
| `desktop` | 1100px | the compact band above `phone` collapses the live TV categories rail and stacks the Favorites filter groups |

| Step | Height | Where the layout changes |
| --- | --- | --- |
| `short` | 400px | landscape phones |
| `compact` | 600px | short windows: docks and dialogs give up their extra rows |

- A step's `below` query includes it (`width-below(phone)` is
  `max-width: 640px`); its `above` query starts one pixel later
  (`min-width: 641px`), so a pair never overlaps or leaves a gap.
- `@include bp.width-below(tablet) { … }` for one condition;
  `@media #{bp.width-below(phone)} and #{bp.height-above(compact)}` for a
  compound one. The same functions exist for heights.
- TypeScript reads `widthBelow('phone')` and friends, or the named queries
  (`PHONE_VIEWPORT_QUERY`, `LIVE_COMPACT_VIEWPORT_QUERY`), through
  `viewportMediaQuery()`, which returns `null` where `matchMedia` is missing.
- Container queries size a component by its own box and keep local widths;
  the player controls' 719px container width and its TypeScript mirror
  (`controls-layout.ts`) are one such pair.
- `styles:scales:validate` also counts the distinct literal widths and
  heights left in `@media` queries (11 on introduction: 560, 768, 780px…);
  the count only goes down. Snap a near miss to a step only when the
  surface should switch with the rest of the app at that width.

## Theme Guidance

The built-in catalog and theme-value normalization live in
`libs/shared/interfaces/src/lib/theme-presets.ts`. Keep existing persisted
identifiers stable. Unknown saved values normalize to System; partial settings
updates that omit the theme preserve the saved choice.

The palette picker uses the existing keyboard-accessible radio directives in
one group. System leads as a full-width row. Below it the named miniature
samples, which use the same app tokens as the real theme, sit in a five-column
grid (three on narrow settings containers) under Light, Dark and Special
headings; Special holds Black OLED and High Contrast. While System is selected,
two menus below the group choose the preset for a light device and for a dark
one, each listing only presets of that mode in the picker's order. These
choices are stored as `systemLightTheme` and `systemDarkTheme`.
`normalizeSystemTheme()` falls back to Light or Dark for a missing value or one
of the other mode. Selection previews immediately, Save persists it, and
Discard restores the saved choice and its System listener when needed. The pair
is applied before the theme, since System resolves through it.

App palette declarations live in `apps/web/src/_theme-palettes.scss`.
`m3-theme.scss` includes them for body contexts, and the lazy settings theme
picker includes them for decorative preview contexts.
`_warm-theme.scss` supplies the Material color ramps for Cream/Mocha;
`_dark-variant-themes.scss` supplies Night Owl, Black OLED and High Contrast.
`_editor-themes.scss` holds the presets taken from editor colour schemes
(Catppuccin, Tokyo Night, Dracula, Nord, Gruvbox, Rosé Pine, Monokai) as one
map of surface, text and accent colours; one mixin emits each preset's app
roles and sample, another its Material roles over a neutral ramp interpolated
from those surfaces. Surfaces come from each scheme's own UI palette, not the
terminal file's single background; text, accent-text and focus-ring shades
are fitted to the contrast checks in `m3-theme.spec.ts`.
Night Owl uses navy surfaces and cool accents. Black OLED uses a black
background and raised graphite surfaces for cards, inputs and overlays. High
Contrast uses black surfaces, white text, a yellow selection, visible widget
borders and separators, and a 3px focus ring. The `--app-focus-ring-width`
token overrides the mixin's 2px default. High Contrast shares the Black OLED
base and overrides its own app and Material roles. Material component colors
reference `--mat-sys-*` roles through aliases on `html`, `body`, and dark theme
contexts. The aliases resolve against the active preset and accent on `body`
and the dark colors in nested panels. Samples emit only their seven displayed
app roles from the same palette mixins.
Dark variants emit their app overrides over the shared `.dark-theme` defaults
on the same body element; their mixins skip repeating the full dark palette.
Light and Cream likewise share the `.light-theme` defaults on the body; `html`
retains the same light fallback. Cream emits only its differing app roles.
Adding a built-in preset requires catalog metadata, app/Material colors,
localized naming, and computed contrast/persistence coverage. Do not introduce
per-component preset conditions or duplicate sample-only palettes. Typography,
spacing, media artwork and the fixed over-video control palette stay unchanged.

An optional accent (`themeAccent`, ids in
`libs/shared/interfaces/src/lib/theme-accent.ts`) lays a user colour over any
preset. A missing or `null` value keeps the preset's own selection colour.
`SettingsService` loads `theme-accent-tokens.ts` on the first custom accent,
including a saved accent at startup. The module derives the roles against the
active preset's surface tokens. The service sets the roles inline on `<body>`
with a `data-theme-accent` attribute. Only the accent's OKLCH lightness moves.
Where a selected row's `--app-muted-on-tint-color` would fall under 4.5:1 on the
accent's tint, `--app-selection-surface` is set to a weaker mix.
The accent is also text (badges, selected labels), so it keeps 4.5:1 against
every surface and its plain selection tint; the selection-text role keeps
4.5:1 on the strongest tint too. One on-accent colour, used for
`--app-selection-on-color` and `--mat-sys-on-primary`, keeps 4.5:1 on the
accent, on Material primary and on fills pulled 20–40% toward the heading
ink; the accent darkens or lightens further until one does. The
roles are re-derived on every theme change, including System's OS switches.
The swatches preview each accent in the current theme. The "theme colour"
swatch reads the preset's own colour from a `data-theme-preview` context.
Discard and completing a playlist
backup import restore the saved appearance. The accent's specs read the shipped
palettes, so a new preset or palette change re-runs every accent's contrast check.


### Light Theme

- Flat beats glossy
- White and app-owned widget/content surface layers should separate content
- Selection should read as a blue outline plus soft tint, not a solid slab

### Dark Theme

- Slight translucency is acceptable
- Background layers can be deeper and more cinematic
- Keep contrast readable without going pure white everywhere

## Reuse Strategy

Before creating new markup or CSS:

1. Check whether `app-channel-list-item` can be reused.
2. Check whether `app-epg-timeline` already provides the correct structure.
3. Check whether `nav-list.scss` already solves the list-selection problem.
4. Inspect the public APIs of `@iptvnator/ui/components`,
   `@iptvnator/ui/epg`, `@iptvnator/ui/playback`,
   `@iptvnator/ui/shared-portals`, `@iptvnator/portal/shared/ui`, and
   `@iptvnator/playlist/shared/ui`.
5. Put provider-neutral collection loading, persistence, and cross-provider
   orchestration in `@iptvnator/portal/shared/data-access`, not a UI library or
   the shared util library.
6. Extend tokens first, duplicate styles last.

## Implementation Workflow

When updating IPTVnator UI:

1. Inspect the current shared component first.
2. Reuse the shared structure where possible.
3. Keep selection, progress, and spacing in sync across Xtream, Stalker, and shared portal views.
4. Verify in both light and dark themes.
5. Run the focused component/unit target and the closest Playwright workflow.
6. Use the running Electron app through CDP only for Electron-only gaps or
   additional layout inspection; it does not replace available E2E coverage.

## Anti-Patterns

Avoid these:

- introducing a new selected-state color unrelated to the theme tokens
- introducing independent dark-only EPG surface palettes
- duplicating channel row markup in portal-specific views
- showing placeholder logos behind real logos
- making entire panes scroll when only the list should scroll
- using dark translucent fills unchanged in light theme
- solving cramped sidebars with smaller fonts instead of shorter labels
- rounding a scroller's corners (`border-radius` with `overflow`) when it holds
  composited effects such as `backdrop-filter`: each effect gets a clip mask
  the size of the scroller; paint the corner instead (see the content surface
  corner in the [workspace shell contract](workspace-shell.md#content-surface-corner))

## Definition Of Done For UI Changes

A visual change is not done until:

1. Shared component reuse was considered first.
2. Light theme and dark theme both look intentional.
3. Selection and progress states match existing IPTVnator patterns.
4. Scroll behavior is correct.
5. The result was checked in the running app for layout-sensitive work.

### Source row keyboard access

A Sources row (`app-source-row`, regular size) opens on a click anywhere on
it, and it also holds a drag handle and its actions. Like `app-content-card`,
it opens from the keyboard through a dedicated element that is a sibling of
those controls: the title and meta block `.source-row__body`
(`role="button"`, `tabindex="0"`, named by the source's display name,
`aria-current` on the active source, `aria-disabled` while busy). Enter and
Space open the source (Space prevents the page scroll), and Tab reaches each
row before its actions. Never put `role="button"` or key handlers on the whole
row: the actions would sit inside a button, and their Enter and Space would
bubble into it. The row draws the ring for that element, inset
(`$offset: -2px`), because the list's scroller would cut a ring drawn outside
the full-width row. `R` on a focused row refreshes it, as its menu item shows.
`sources-keyboard.e2e.ts` (Electron) tabs to a row, checks its ring, opens
the source with Enter, and deletes and undoes a source keyboard-only.

### Sources page and playlist switcher

The empty Sources page is a Standby Screen that fills the pane and centers
its block when the cards fit. On shorter screens the block grows, and the
heading through the last source action stay reachable by scrolling.

One `app-source-row` serves both lists: `size="regular"` on the Sources page
(56px, 36px tile, hover actions Refresh, Edit and ⋯; a failing row keeps
Retry in view; touch screens always show the actions) and `size="compact"`
in the switcher (52px, 32px tile, ⋯ only). In both the active source's row
is tinted with the selected-row token; the switcher adds a check. The page
header (title, Clean up, Edit channels, Sort) stays; only the list below it scrolls. The meta line is always type · channels · added · updated · URL, with
empty parts left out; only M3U playlists store a channel count. The helpers
in `@iptvnator/playlist/shared/util` (`source-display`, `source-format`,
`source-list`) own that text, the filters and the counts.

- **No credentials on screen.** Names come from `sourceDisplayName`: a URL, a
  URL-derived name such as `get.php?username=…&password=…` or any name holding
  the source's password, MAC or URL secrets becomes the host. URLs come from
  `sourceDisplayUrl`, built on `stripUrlCredentials` (beside it in
  `source-display`, out of the eager logging barrel): no
  userinfo, sensitive query or fragment parameters, or Xtream path
  credentials; Xtream shows `scheme://host:port · username`. Copy URL copies
  the full address on request.
- **Delete with Undo.** A single delete has no confirmation: the row leaves
  every list at once (`SourceRemovalService.pendingIds`) and the delete runs
  when the four-second Undo window ends. The window is the service's own
  timer, not the toast's: it starts once the Undo toast is on screen, and
  another message replacing the toast (a refresh finishing elsewhere) does
  not shorten it. If the toast cannot open (its chunk failed to load), the
  source stays, and a second delete commits the first only once its Undo
  was on screen (otherwise the first is cancelled). The toast's close button commits
  at once, and quitting within the four seconds keeps the source. Deleting the active source
  switches to the next row; Undo switches back only if no other source was
  chosen since. A desktop Xtream delete brings its row back as "Removing…"
  with progress and Cancel on the Sources page; the switcher leaves the
  source out until the delete ends. When the delete took the row and with
  it the focus, the toast's Undo takes the focus. A delete from the
  switcher closes the popover first, since its focus trap would keep the
  keyboard from Undo: Undo takes the focus and returns it to the trigger
  (`SourceRemovalOptions.returnFocusTo`). A source cannot be removed while
  a refresh clears and refills it: every refresh (a Sources row, the
  switcher, the Xtream flow, the startup auto-refresh), every Xtream import
  and every delete holds the source in the root `SourceActivityService`,
  which both lists, the removal service and a second refresh consult. The
  Xtream route session takes its hold on the refresh's `NavigationEnd`, so
  the catalog is never idle between the delete and the re-import. The Sources page shows
  a switcher refresh as busy. Bulk cleanup keeps its confirmation dialog.
- **Side list.** Type and, on desktop, Status (Any / Responding / Not
  responding) combine and persist (`SourcesViewStateService`); each group
  counts within the other's choice. The page checks every source, not only
  the rows a filter shows (`keepSourcesChecked`): a saved status filter
  would otherwise hide the unchecked sources it is waiting for.
- **Switcher.** The trigger is a 40px secondary button; ⌘P / Ctrl+P opens it
  (⌘K stays the command palette). The popover is a CDK connected overlay, so
  row menus open above it, not inside its scrolling list. Focus stays in the
  search field, which drives a `role="listbox"` through
  `aria-activedescendant`: ↑/↓ move and wrap, Enter opens, Shift+F10 opens
  the highlighted row's menu, Escape closes and returns focus to the
  trigger. The compact row's ⋯ is pointer-only (`aria-hidden`, not
  focusable), since an option may not contain a control. "Recent" lists the
  three most recently opened sources once there are six or more. The search
  field is the shared 36px search field (`--app-search-*`). The popover is a
  height-capped column in which only the list shrinks and scrolls: every
  other part is `flex: none`. Otherwise a long list (hundreds of sources)
  squeezes them in proportion to its size, and the type filter collapses.

### Network source indicators (Electron)

The status dot on a source tile reads `SourceStatusService`: green answers,
red does not, orange is an expired account, grey is not checked yet; local
files have no dot. On desktop the live `SourceHealthService` result wins; the
last conclusive result per source is kept across restarts
(`SourceHealthHistoryService`, no URL or credential stored, only a 32-bit
fingerprint of the connection), so a source that failed yesterday shows as
failing before it is checked again, with "Not responding · 3 days". An
edited address or account is a new connection: its kept result no longer
counts, and its history starts over. The dot's tooltip and accessible name give the
check's cause (`SourceStatus.reason`: access denied, account disabled,
timeout…, kept with the history) and check time; M3U checks say they
cover the playlist URL, not its channels. Retry and Check
again rerun the check; they are not a playlist refresh. The browser build
checks only Xtream accounts.

For Xtream, the dot's accessible label describes the account check. The
switcher subtitle independently reports the current inline playback result
for the active source. It returns to the source type while loading, on
close or when playback belongs to another source. A failed movie or
channel leaves the account check, filters and cleanup eligibility unchanged.

### Inactive-source cleanup dialog

Electron Sources offers a library-wide cleanup action even when page filters
hide all rows. The confirmation dialog groups confirmed inactive accounts,
uncertain candidates, skipped sources and deletion outcomes. It preserves
checkbox choices on recheck, labels destructive consequences, and announces
progress. During deletion Escape/backdrop closing is disabled; Stop after
current source finishes the current operation. Healthy sources appear only in
the summary. Source titles wrap; credential-bearing URLs are not displayed.

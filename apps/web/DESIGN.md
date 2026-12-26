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
  # app-field: the chosen text field; other forms are migrating from input-outlined.
  input-compact:
    textColor: "{colors.heading-mist}"
    rounded: "{rounded.lg}"
    padding: "0 10px"
    height: "36px"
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

<!-- impeccable:design-map -->
Name: IPTVnator Player
Colors: primary: selection-blue-dark #78adff; secondary: provider-xtream #2f7bff; tertiary: live-red-light #d12c2c; neutral: shell-graphite #0d0f12; primary: selection-blue-light #2f7bff (+3 more in the sidecar)
Fonts: Inter Variable (display, heading, section-title, title, body, label, caption); JetBrains Mono (mono)
Spacing: 0-5 2px, 1 4px, 1-5 6px, 2 8px, 2-5 10px, 3 12px, 4 16px, 5 20px, 6 24px, 8 32px, 10 40px, 12 48px
Radius: 2xs 2px, xs 4px, sm 6px, md 8px, lg 10px, xl 12px, 2xl 14px, 3xl 16px, 4xl 20px, full 999px
North Star: "The Quiet Projection Booth"
Rules:
- The One Voice Rule. Selection blue is the only accent in app chrome.
- The Token-Only Rule. Components read `--app-*` tokens (Material-owned roles
- The Fixed Stage Rule. Video and its overlays never follow the app theme:
- The Four Weights Rule. Font weights are 400, 500, 600 or 700 and nothing
- The Short Label Rule. When a label does not fit a rail or chip, shorten the
- The rem Rule. Sizes come from the `--app-text-*` scale in rem so they
- The One Scroller Rule. Every pane has exactly one scroll owner.
- The Flat-At-Rest Rule. A surface gains shadow only when it floats (menu,
- The Paint-the-Corner Rule. Never put `border-radius`, `mask` or
Elevation:
- Elev 1: 0 1px 4px rgba(0,0,0,.55)
- Elev 2: 0 6px 16px rgba(0,0,0,.12)
- Elev 3: 0 12px 32px rgba(0,0,0,.45)
- Elev 4: 0 18px 40px rgba(0,0,0,.35)
- Elev 5: 0 20px 60px rgba(0,0,0,.45)
- Popover shadow (dark 0 24px 70px rgba(0,0,0,.6), light
- Selection glow (outer shadow in --app-selection-glow): current EPG programme,
Don't:
- Don't add vertical side borders, left accent strips or any shadow or
- Don't introduce a new accent, gradient text, neon glow, glassmorphism or
- Don't paint hover in the selection colour, or invent a second selection
- Don't use outlined buttons, circular icon buttons, Material ripples or a
- Don't reuse a dark translucent fill unchanged in a light theme, or write
- Don't add illustrations, glows or gradients to empty and error states,
  except the source signal screen (a source that fails) and the standby
  screen (first-run welcome, nothing saved yet, a pane waiting for a
  channel; both in the UI guidelines).
- Don't shrink fonts to fit cramped rails; shorten the label.
- Don't round a scroller or clip an ancestor of composited effects; don't
- Don't theme video or its overlays with app tokens, or apply
- Don't treat existing hard-coded EPG, layout or selection colours as
Full: .impeccable/design-full.md (read a section when you need its detail)

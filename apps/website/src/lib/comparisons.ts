/**
 * Registry of the comparison pages under `/compare/`.
 *
 * Most of them compare IPTVnator's own options against each other — connection
 * types, playback engines, editions — so every claim can be checked against
 * this repository. A page that names other software follows stricter rules:
 * only platform and feature facts that are stable and publicly documented, a
 * dated `ThirdPartyNote`, no logos or brand styling, no download links to the
 * other project, and no claim that a feature is missing unless it was checked.
 * Prefer describing what IPTVnator does and letting the difference speak.
 */

export type ComparisonSlug =
  | 'm3u-vs-xtream-vs-stalker'
  | 'playback-engines'
  | 'desktop-vs-browser'
  | 'iptvnator-vs-vlc'
  | 'iptvnator-vs-kodi'
  | 'computer-vs-tv-box';

export interface ComparisonEntry {
  slug: ComparisonSlug;
  /** Short name for breadcrumbs, cards and the switcher. */
  label: string;
  /** The question the page answers, one sentence. */
  question: string;
  /** Site-relative href including the GitHub Pages base. */
  href: string;
}

export const COMPARISONS: readonly ComparisonEntry[] = [
  {
    slug: 'm3u-vs-xtream-vs-stalker',
    label: 'M3U vs Xtream Codes vs Stalker',
    question:
      'Your provider gave you a link, a login or a MAC address. Which one should you use, and what does each give you inside the app?',
    href: '/iptvnator/compare/m3u-vs-xtream-vs-stalker/',
  },
  {
    slug: 'playback-engines',
    label: 'Playback engines',
    question:
      'Built-in web players, MPV, VLC or the embedded MPV engine: which one plays your streams, and what do you give up by switching?',
    href: '/iptvnator/compare/playback-engines/',
  },
  {
    slug: 'desktop-vs-browser',
    label: 'Desktop app vs browser version',
    question:
      'The desktop app and the self-hosted browser version share one codebase. Here is exactly what the browser cannot do.',
    href: '/iptvnator/compare/desktop-vs-browser/',
  },
  {
    slug: 'iptvnator-vs-vlc',
    label: 'IPTVnator vs VLC',
    question:
      'VLC opens an M3U playlist too. When is that enough, and what does a player built around IPTV add on top?',
    href: '/iptvnator/compare/iptvnator-vs-vlc/',
  },
  {
    slug: 'iptvnator-vs-kodi',
    label: 'IPTVnator vs Kodi',
    question:
      'Kodi is a whole media center and reaches IPTV through a PVR add-on. When is that the right shape, and when do you want a player that only does IPTV?',
    href: '/iptvnator/compare/iptvnator-vs-kodi/',
  },
  {
    slug: 'computer-vs-tv-box',
    label: 'Computer vs TV box',
    question:
      'A set-top box in the living room or a computer at a desk: where should IPTV actually run, and what does each make easy?',
    href: '/iptvnator/compare/computer-vs-tv-box/',
  },
];

export const COMPARE_HUB_HREF = '/iptvnator/compare/';

export function comparisonBySlug(slug: ComparisonSlug): ComparisonEntry {
  const entry = COMPARISONS.find((comparison) => comparison.slug === slug);
  if (!entry) {
    throw new Error(`Unknown comparison slug: ${slug}`);
  }
  return entry;
}

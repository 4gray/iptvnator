/**
 * Registry of the feature landing pages under `/features/`. The hub, the
 * per-page switcher, the homepage cards and the build test all read from
 * here, so adding a page means adding one entry and one `.astro` file.
 */

export type FeatureSlug =
  | 'm3u-player'
  | 'xtream-codes-player'
  | 'stalker-portal-player'
  | 'epg'
  | 'remote-control';

export interface FeatureGuide {
  href: string;
  label: string;
}

export interface FeatureEntry {
  slug: FeatureSlug;
  /** Short name used in breadcrumbs, cards and the switcher. */
  label: string;
  /** One sentence for cards. */
  summary: string;
  /** Site-relative href including the GitHub Pages base. */
  href: string;
  guide: FeatureGuide;
}

export const FEATURES: readonly FeatureEntry[] = [
  {
    slug: 'm3u-player',
    label: 'M3U playlist player',
    summary:
      'Load M3U and M3U8 playlists from a link, a file or text, and browse tens of thousands of channels with groups, favorites and search.',
    href: '/iptvnator/features/m3u-player/',
    guide: { href: '/iptvnator/blog/m3u-playlist-epg-setup-guide/', label: 'M3U and EPG setup guide' },
  },
  {
    slug: 'xtream-codes-player',
    label: 'Xtream Codes player',
    summary:
      'Sign in with server URL, username and password for live TV, movies and series with posters, details, catch-up and offline downloads.',
    href: '/iptvnator/features/xtream-codes-player/',
    guide: { href: '/iptvnator/blog/xtream-codes-setup-guide/', label: 'Xtream Codes setup guide' },
  },
  {
    slug: 'stalker-portal-player',
    label: 'Stalker portal player',
    summary:
      'Connect Stalker and Ministra portals by MAC address, the way a MAG box does, with live TV, radio, movies, series and an account page.',
    href: '/iptvnator/features/stalker-portal-player/',
    guide: { href: '/iptvnator/blog/stalker-portal-setup-guide/', label: 'Stalker portal setup guide' },
  },
  {
    slug: 'epg',
    label: 'TV guide (EPG)',
    summary:
      'XMLTV files and portal schedules become a program guide: now and next in every list, a timeline under the player, and catch-up for archived programs.',
    href: '/iptvnator/features/epg/',
    guide: { href: '/iptvnator/blog/m3u-playlist-epg-setup-guide/', label: 'M3U and EPG setup guide' },
  },
  {
    slug: 'remote-control',
    label: 'Phone remote control',
    summary:
      'The desktop app serves a web remote to any phone on your network: channel up and down, direct numbers, volume, and a now-playing panel.',
    href: '/iptvnator/features/remote-control/',
    guide: { href: '/iptvnator/blog/remote-control-guide/', label: 'Phone remote control guide' },
  },
];

export const FEATURES_HUB_HREF = '/iptvnator/features/';

export function featureBySlug(slug: FeatureSlug): FeatureEntry {
  const entry = FEATURES.find((feature) => feature.slug === slug);
  if (!entry) {
    throw new Error(`Unknown feature slug: ${slug}`);
  }
  return entry;
}

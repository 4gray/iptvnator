import type { BlogTag } from './blog-tags';

/**
 * The blog index as a programme guide: posts are programmes, topics are
 * channels, the publication date is the time slot. Lane assignment and the
 * packing of overlapping blocks happen here at build time, so the page itself
 * only positions boxes with CSS.
 */
export type LaneId = 'releases' | 'setup' | 'watching' | 'tv' | 'notices';

export interface Lane {
  id: LaneId;
  title: string;
  note: string;
  /** Which segment of the filter shows this lane. */
  kind: 'releases' | 'guides' | 'notices';
}

export const LANES: readonly Lane[] = [
  { id: 'releases', title: 'Releases', note: 'What changed', kind: 'releases' },
  { id: 'setup', title: 'Set up', note: 'Sources and guide', kind: 'guides' },
  { id: 'watching', title: 'Watching', note: 'Player and library', kind: 'guides' },
  { id: 'tv', title: 'TV & server', note: 'Share your library', kind: 'guides' },
  { id: 'notices', title: 'Notices', note: 'Safety and news', kind: 'notices' },
];

export interface ProgrammePost {
  id: string;
  pubDate: Date;
  tags: readonly BlogTag[];
}

/** Posts whose tags describe the technology rather than the reason to read them. */
const LANE_BY_POST: Record<string, LaneId> = {
  'host-server-pairing-guide': 'tv',
  'tv-without-server-guide': 'tv',
  'lg-webos-install-guide': 'tv',
  'self-hosted-server-storage-guide': 'tv',
  'remote-control-guide': 'tv',
  'dreaminator-enigma2': 'tv',
  'macos-arm-app-damaged-fix': 'notices',
  'embedded-mpv-macos-experiment': 'notices',
  welcome: 'notices',
  'playlist-backup-restore-guide': 'watching',
  'alternative-sources-guide': 'watching',
  'library-organization-guide': 'watching',
  'offline-downloads-guide': 'watching',
};

const SETUP_TAGS: readonly BlogTag[] = ['m3u', 'xtream-codes', 'stalker-portal', 'epg'];

export function laneOf(post: ProgrammePost): LaneId {
  if (post.tags.includes('release')) return 'releases';
  if (LANE_BY_POST[post.id]) return LANE_BY_POST[post.id];
  if (post.tags.includes('security')) return 'notices';
  // A post about playback that mentions a source type is still about watching.
  if (post.tags.some((tag) => SETUP_TAGS.includes(tag)) && !post.tags.includes('playback')) return 'setup';
  return 'watching';
}

const DAY_MS = 86_400_000;
export const PX_PER_DAY = 9;
export const BLOCK_WIDTH = 236;
const BLOCK_GAP = 8;

export const dayOffset = (date: Date, start: Date): number =>
  Math.round(((date.valueOf() - start.valueOf()) / DAY_MS) * PX_PER_DAY);

/** First row in which each block (by left edge, ascending) does not touch the one before it. */
export function packRows(lefts: readonly number[]): number[] {
  const ends: number[] = [];
  return lefts.map((left) => {
    const free = ends.findIndex((end) => end <= left);
    const row = free < 0 ? ends.length : free;
    ends[row] = left + BLOCK_WIDTH + BLOCK_GAP;
    return row;
  });
}

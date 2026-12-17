import { getCollection } from 'astro:content';
import { GUIDE_GROUPS } from './guides';

/**
 * The home page is a TV: each section is a channel with its own ident colour.
 * The hero's rail previews them on the big screen and the sections below carry
 * the same number, name and colour. Every picture shows fictional demo data.
 */
export interface Channel {
  id: string;
  name: string;
  /** One line under the name in the rail. */
  note: string;
  color: string;
  title: string;
  text: string;
  image: { src: string; alt: string; width: number; height: number };
  /** Secondary action while the channel is on the big screen. */
  more: { label: string; href: string };
}

const BLUE = '#78adff';
const GOLD = '#ffcf5c';
const VIOLET = '#a99bff';
const WARM = '#ff8a5c';

const SHOTS = '/iptvnator/screenshots';
const GUIDE_SHOTS = '/iptvnator/blog/guides/screenshots';
const published = new Set((await getCollection('blog', (post) => !post.data.draft)).map((post) => post.id));
const guideCount = GUIDE_GROUPS.flatMap((group) => group.posts).filter((id) => published.has(id)).length;

export const CHANNELS: readonly Channel[] = [
  {
    id: 'on-air',
    name: 'On air',
    note: 'What IPTVnator is',
    color: BLUE,
    title: 'Every playlist, one player.',
    text: 'Paste the link, login or MAC address your provider gave you. Live TV with a guide, movies and series, on your computer, your TV or in a browser.',
    image: { src: `${SHOTS}/dashboard-cinematic.webp`, alt: 'IPTVnator dashboard with a featured film, continue watching and live favorites', width: 1600, height: 1100 },
    more: { label: 'All platforms', href: '/iptvnator/download/' },
  },
  {
    id: 'live-tv',
    name: 'Live TV & guide',
    note: 'EPG, catch-up, timeline',
    color: BLUE,
    title: 'The guide sits next to the picture.',
    text: 'A program guide for M3U, Xtream and Stalker, catch-up where your provider has it, and a timeline you can open in fullscreen.',
    image: { src: `${SHOTS}/programme-guide.webp`, alt: 'Program guide timeline for eight demo channels open over a fullscreen stream', width: 1600, height: 1004 },
    more: { label: 'More on live TV', href: '#live-tv' },
  },
  {
    id: 'movies',
    name: 'Movies & series',
    note: 'TMDB posters, lists, downloads',
    color: GOLD,
    title: 'Your catalog, finally browsable.',
    text: 'Posters and cast from TMDB, lists for later, downloads for the train.',
    image: { src: `${SHOTS}/series-details-cinematic.webp`, alt: 'Details of the fictional series Skyline Sentinels with seasons and episode stills', width: 1600, height: 1100 },
    more: { label: 'More on movies', href: '#movies' },
  },
  {
    id: 'multiview',
    name: 'Multiview',
    note: 'Up to four streams',
    color: VIOLET,
    title: 'Four streams, one screen.',
    text: 'Side by side, in a grid or picture in picture, with the sound on the one you choose.',
    image: { src: `${GUIDE_SHOTS}/guide-multiview-grid.webp`, alt: 'Four demo streams playing in a two by two grid', width: 1600, height: 1000 },
    more: { label: 'More on multiview', href: '#multiview' },
  },
  {
    id: 'tv',
    name: 'On your TV',
    note: 'LG, Samsung, phone as remote',
    color: WARM,
    title: 'The couch is a channel too.',
    text: 'LG and Samsung apps that need no home server, and your phone as the remote.',
    image: { src: `${GUIDE_SHOTS}/guide-tv-home.webp`, alt: 'IPTVnator on a TV, with the fictional film Black Harbor ready to continue', width: 1600, height: 900 },
    more: { label: 'More on TVs', href: '#tv' },
  },
  {
    id: 'guides',
    name: 'Guides',
    note: `${guideCount} how-tos by task`,
    color: VIOLET,
    title: 'Pick a task, start there.',
    text: 'Connect a source, fix the schedule, get a stubborn stream to play. Each guide covers one job.',
    image: { src: `${GUIDE_SHOTS}/guide-lists-rail.webp`, alt: 'A list of favorite films in IPTVnator, from the guide about lists', width: 1600, height: 1000 },
    more: { label: 'Open the guides', href: '/iptvnator/guides/' },
  },
  {
    id: 'download',
    name: 'Download',
    note: 'Windows, macOS, Linux, Docker',
    color: GOLD,
    title: 'Free, with no account.',
    text: 'Installers for Windows, macOS and Linux, a Docker image for the browser, and builds for your TV.',
    image: { src: `${SHOTS}/dashboard-themes.webp`, alt: 'The dashboard split diagonally between the light and the dark theme', width: 1600, height: 1100 },
    more: { label: 'See every download', href: '/iptvnator/download/' },
  },
];

export function channelById(id: string): Channel & { number: number } {
  const index = CHANNELS.findIndex((channel) => channel.id === id);
  if (index < 0) throw new Error(`Unknown channel: ${id}`);
  return { ...CHANNELS[index], number: index + 1 };
}

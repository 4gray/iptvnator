import { generateSyntheticEpg } from './synthetic-epg';
import {
    escapeMarketingSvg,
    marketingSlug,
    renderMarketingLogoSvg,
} from './marketing-live-fixtures';

/** Ordered cases shared by M3U, Xtream and Stalker. Keep the four media IDs last. */
export const EDGE_GROUPS = [
    { id: '5401', name: 'Logo availability' },
    { id: '5402', name: 'Logo shapes' },
    { id: '5403', name: 'Programme guide' },
    { id: '5404', name: 'Playback' },
];

export const EDGE_MOVIE = {
    id: 63_000,
    name: 'Inkbox Rehearsal',
    group: { id: '6401', name: 'Without metadata' },
};

type Logo =
    | 'none'
    | 'missing'
    | 'corrupt'
    | 'wide'
    | 'tall'
    | 'white'
    | 'black'
    | 'guide';
type Guide = 'long' | 'sparse' | 'empty' | 'future';
const cases: { name: string; logo?: Logo; guide?: Guide }[] = [
    { name: 'Plover Desk' },
    { name: 'Maple Turn', logo: 'none' },
    { name: 'Frosted Lane', logo: 'missing' },
    { name: 'Studio Acorn', logo: 'corrupt' },
    { name: 'Mallow Horizon', logo: 'wide' },
    { name: 'North Spire', logo: 'tall' },
    { name: 'Glacier Finch', logo: 'white' },
    { name: 'Obsidian Kite', logo: 'black' },
    {
        name: 'Briar Quay Community Workshop and Neighbourhood Arts Weekend Broadcast',
        guide: 'long',
    },
    { name: 'Cedar Prism', logo: 'guide', guide: 'sparse' },
    { name: 'Elmfield Picture House', guide: 'empty' },
    { name: 'Clock Orchard', guide: 'future' },
    { name: 'Lantern Annex' },
    { name: 'Fir Junction' },
    { name: 'Pocket Pier' },
    { name: 'Almond Circuit' },
];

export const EDGE_LOGO_DIRECTORY = '/assets/edge/logo/';

/** Container suffix for direct M3U and Stalker playback. Fault probes start in HLS. */
export function edgeMediaExtension(id: number): string {
    if (id === 53_008) return 'mpd';
    if (id === 53_009) return 'mkv';
    return id >= 53_012 || id % 2 === 0 ? 'm3u8' : 'ts';
}

export const EDGE_CHANNELS = cases.map((entry, index) => {
    const id = 53_000 + index;
    const logo = `${EDGE_LOGO_DIRECTORY}${id}.svg`;
    return {
        ...entry,
        id,
        group: EDGE_GROUPS[Math.floor(index / 4)],
        epgId: `edge-${id}.fictional`,
        logoPath: entry.logo === 'none' || entry.logo === 'guide' ? '' : logo,
        // A guide fallback would conceal broken playlist artwork.
        guideLogoPath: ['none', 'missing', 'corrupt'].includes(entry.logo ?? '')
            ? ''
            : logo,
    };
});

export function edgeProgrammes(
    channel: (typeof EDGE_CHANNELS)[number],
    nowSeconds: number
) {
    if (channel.guide === 'empty') return [];
    return generateSyntheticEpg(
        channel.epgId,
        nowSeconds - 86_400,
        nowSeconds + 2 * 86_400
    )
        .filter(
            (entry) =>
                channel.guide !== 'future' || entry.start >= nowSeconds + 3600
        )
        .map((entry) => {
            const title =
                channel.guide === 'long'
                    ? 'How the Residents of Briar Quay Rebuilt the Old Harbour Workshop and Turned It into a Theatre for the Whole Neighbourhood'
                    : entry.title;
            return {
                ...entry,
                title,
                category: channel.guide === 'sparse' ? '' : entry.category,
                description:
                    channel.guide === 'sparse'
                        ? ''
                        : `${title} on ${channel.name}.`,
            };
        });
}

/** Both servers send the same bytes, including the deliberate HTTP and decoding failures. */
export function edgeLogoResponse(file: string) {
    const channel = EDGE_CHANNELS.find(({ id }) => file === `${id}.svg`);
    if (!channel || channel.logo === 'none' || channel.logo === 'missing') {
        return { status: 404, type: 'text/plain', body: 'No logo' };
    }
    const type = 'image/svg+xml';
    if (channel.logo === 'corrupt') {
        return { status: 200, type, body: '<svg><incomplete' };
    }
    if (channel.logo === 'white' || channel.logo === 'black') {
        const body = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160"><path fill="${channel.logo}" d="M12 80 74 14l-2 42 76-29-43 75-36 13-38 31 16-58z"/></svg>`;
        return { status: 200, type, body };
    }
    if (channel.logo === 'wide' || channel.logo === 'tall') {
        const wide = channel.logo === 'wide';
        const width = wide ? 480 : 80;
        const height = wide ? 80 : 480;
        const body = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" rx="18" fill="#115d70"/><text transform="translate(${width / 2} ${height / 2}) rotate(${wide ? 0 : -90})" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" font-size="46" fill="#fff">${escapeMarketingSvg(channel.name)}</text></svg>`;
        return { status: 200, type, body };
    }
    return {
        status: 200,
        type,
        body: renderMarketingLogoSvg(marketingSlug(channel.name), '256x256'),
    };
}

import {
    MARKETING_LIVE_CATEGORIES,
    MARKETING_LIVE_CHANNELS,
    MARKETING_LOGO_ASSET_PATH,
    marketingSlug,
} from './marketing-live-fixtures';

export const MARKETING_LIVE_STREAM_ID_BASE = 52_000;

/** The mapping walkthrough starts with a local alias that needs manual matching. */
const MANUAL_ALIASES = new Map([
    ['Aurora News', 'Aurora Local'],
    ['Civic One', 'Civic Pulse'],
    ['Fieldside Sports', 'Fieldside One'],
    ['Kitchen Lab', 'Story Lantern'],
    ['Atlas Docs', 'Atlas Culture'],
]);

/** Local URL imports and the screenshot file share channels, groups and streams. */
export function renderMarketingM3u(
    origin: string,
    mode: 'guided' | 'manual' = 'guided'
): string {
    const manual = mode === 'manual';
    const lines = [
        manual ? '#EXTM3U' : `#EXTM3U x-tvg-url="${origin}/demo/guide.xml"`,
    ];
    for (const [index, channel] of MARKETING_LIVE_CHANNELS.entries()) {
        const name = manual
            ? (MANUAL_ALIASES.get(channel.name) ?? channel.name)
            : channel.name;
        // The mapping exercise changes guide identity only. Keep the station mark.
        const slug = marketingSlug(channel.name);
        const id = manual ? `demo-${index + 1}` : `${slug}.fictional`;
        const group = MARKETING_LIVE_CATEGORIES.find(
            (entry) => entry.key === channel.categoryKey
        );
        if (!group)
            throw new Error(`Unknown marketing group: ${channel.categoryKey}`);
        const logo = `${origin}${MARKETING_LOGO_ASSET_PATH}/${slug}.svg?size=256x256`;
        const streamId = MARKETING_LIVE_STREAM_ID_BASE + index;
        // Both imports use a rolling playlist so a channel keeps playing across clip boundaries.
        const stream = manual
            ? `${origin}/live/marketing/marketing/${streamId}.m3u8`
            : `${origin}/demo/live/${streamId}.m3u8`;
        lines.push(
            `#EXTINF:-1 tvg-id="${id}" tvg-name="${name}" tvg-logo="${logo}" group-title="${group.name}",${name}`,
            stream
        );
    }
    return `${lines.join('\n')}\n`;
}

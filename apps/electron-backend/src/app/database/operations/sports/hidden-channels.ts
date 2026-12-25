import {
    channelHiddenTest,
    isChannelVisibilityState,
    m3uChannelIdentity,
    type ChannelHiddenTest,
} from '@iptvnator/shared/interfaces';
import {
    readXtreamHiddenTests,
    xtreamChannelIdentity,
} from '../../channel-visibility-state';
import type { SportsDb } from './sports.types';

interface SportsCatalogRow {
    name: string;
    item: unknown;
    /** Xtream only: the provider's category id. */
    category?: unknown;
    /** M3U only. */
    grp?: string;
    address?: string | null;
}

/** Which channels the user hid in the lists of each playlist. */
export function hiddenSportsChannelTest(
    db: SportsDb,
    tables: ReadonlySet<string>
): (playlistId: string, row: SportsCatalogRow) => boolean {
    const xtream = readXtreamHiddenTests(db);
    const m3u = readM3uHiddenTests(db, tables);
    return (playlistId, { name, item, category, grp, address }) => {
        const isHidden = m3u.get(playlistId);
        if (isHidden)
            return isHidden(
                m3uChannelIdentity({
                    name,
                    url: address ?? '',
                    group: { title: grp },
                })
            );
        return (
            xtream.get(playlistId)?.(
                xtreamChannelIdentity(item, name, category)
            ) ?? false
        );
    };
}

function readM3uHiddenTests(
    db: SportsDb,
    tables: ReadonlySet<string>
): Map<string, ChannelHiddenTest> {
    const payload = tables.has('playlist_payloads');
    const meta = tables.has('playlist_document_meta');
    // The saved fields supersede a moved document; an inline one stands alone.
    const documents = [
        'p.payload',
        ...(meta ? ['m.meta'] : []),
        ...(payload ? ['d.payload'] : []),
    ].join(', ');
    const document = payload || meta ? `COALESCE(${documents})` : 'p.payload';
    const rows = db
        .prepare(
            `WITH docs AS MATERIALIZED (
                SELECT p.id, ${document} doc FROM playlists p
                ${payload ? 'LEFT JOIN playlist_payloads d ON d.playlist_id = p.id' : ''}
                ${meta ? 'LEFT JOIN playlist_document_meta m ON m.playlist_id = p.id' : ''}
                WHERE p.type IN ('m3u-url', 'm3u-file', 'm3u-text')
            )
            SELECT id, json_extract(doc, '$.channelVisibility') state
            FROM docs WHERE json_valid(doc)`
        )
        .all() as { id: string; state: string | null }[];
    const tests = new Map<string, ChannelHiddenTest>();
    for (const { id, state } of rows) {
        const parsed: unknown = state === null ? null : JSON.parse(state);
        const test = isChannelVisibilityState(parsed)
            ? channelHiddenTest(parsed)
            : null;
        if (test) tests.set(id, test);
    }
    return tests;
}

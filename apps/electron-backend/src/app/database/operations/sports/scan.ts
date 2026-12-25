import type {
    SportsCatalogOptions,
    SportsDb,
    SportsGuideChannel,
    SportsHit,
    SportsProgrammeRow,
    SportsScanStats,
    SportsSlot,
} from './sports.types';
import { channelSignal, detect, resolveUnknownSports } from './match';
import { matchCatalog } from './catalog';
import { startWindowSql, startWindowValues } from './start-window';
import { compactListing, contextRows } from './broadcast';

const normalizeChannel = (name) =>
    name
        .normalize('NFKC')
        .toLowerCase()
        .replace(
            /(?<![a-z0-9])(?:hd|fhd|uhd|sd|4k|1080p|720p)(?![a-z0-9])/gu,
            ' '
        )
        .replace(/[^\p{L}\d]+/gu, '');
const count = (items, fn) => new Set(items.map(fn)).size;
const tally = (obj, key) => {
    obj[key] = (obj[key] ?? 0) + 1;
};

// Apply the same restriction to the reference list and the programmes. Filter
// before sport inference and ranking so excluded feeds cannot influence results.
function linkFilter(column) {
    return `(trim(${column}) LIKE 'http://_%' OR trim(${column}) LIKE 'https://_%')
        AND trim(${column}) NOT GLOB '*[ "]*'
        AND instr(${column},char(10))=0 AND instr(${column},char(13))=0 AND instr(${column},char(9))=0`;
}

/** How much of a programme description the programme dialog may show. */
const SPORTS_DETAIL_CHARS = 600;

interface ScanState {
    from: number;
    to: number;
    review: boolean;
    hits: SportsHit[];
    hints: SportsHit[];
    pending: SportsHit[];
    missed: Record<string, unknown>[];
    channels: Map<number, SportsGuideChannel>;
    seen: Set<SportsGuideChannel>;
    stats: SportsScanStats;
}

// Never transfer a source URL through the SQLite boundary.
function loadChannels(db: SportsDb, linksOnly: boolean, review: boolean) {
    const channels = new Map<number, SportsGuideChannel>();
    const sources = db.prepare(`SELECT rowid ref, display_name name,
          dense_rank() OVER (ORDER BY source_url) source, dense_rank() OVER (ORDER BY channel_id) channel
          FROM epg_channel_sources ${linksOnly ? 'WHERE ' + linkFilter('source_url') : ''}`);
    for (const { ref, name, source, channel } of sources.iterate() as Iterable<{
        ref: number;
        name: string;
        source: number;
        channel: number;
    }>) {
        channels.set(ref, {
            ref,
            channel,
            source,
            name: normalizeChannel(name) || '#' + ref,
            display: review ? name : undefined,
            sport: channelSignal(name),
            slots: new Map(),
        });
    }
    return channels;
}

function programmeRows(db: SportsDb, linksOnly: boolean, from: Date, to: Date) {
    const rows =
        db.prepare(`SELECT p.start,p.stop,p.title, p.category, substr(p.description,1,160) description,
            substr(p.description,1,${SPORTS_DETAIL_CHARS}) detail,
            CASE WHEN p.stop='' THEN (SELECT min(q.start) FROM epg_programs q
              WHERE q.channel_id=p.channel_id AND q.source_url=p.source_url AND q.start>p.start)
            END next_start,
            c.rowid ref FROM epg_programs p LEFT JOIN epg_channel_sources c
            ON c.channel_id=p.channel_id AND c.source_url=p.source_url
            WHERE ${startWindowSql('p.start')} ${linksOnly ? 'AND ' + linkFilter('p.source_url') : ''}`);
    return rows.iterate(
        ...startWindowValues(+from, +to)
    ) as Iterable<SportsProgrammeRow>;
}

/** The row's place in the guide, or null when it cannot be used. */
function placeRow(state: ScanState, row: SportsProgrammeRow) {
    const start = Date.parse(row.start),
        stop = Date.parse(row.stop || row.next_start);
    const inferred = row.stop === '';
    if (inferred) state.stats.missingStop++;
    const ch = state.channels.get(row.ref);
    const usable =
        ch && stop > start && !(inferred && stop - start > 360 * 60000);
    if (!usable) {
        state.stats.invalid++;
        return null;
    }
    state.seen.add(ch);
    if (state.review) ch.earliest = Math.min(ch.earliest ?? Infinity, start);
    if (inferred) state.stats.inferred++;
    const slot: SportsSlot = { stop };
    if (state.review && !inferred) slot.listing = row.title;
    ch.slots.set(start, ch.slots.has(start) ? null : slot);
    return { start, stop, inferred, ch };
}

type Placed = NonNullable<ReturnType<typeof placeRow>>;
type Programme = Parameters<typeof detect>[0] & {
    title: string;
    description: string;
    category: string;
};

function skipProgramme(
    state: ScanState,
    place: Placed,
    programme: Programme,
    result: ReturnType<typeof detect>
) {
    const { start, stop, inferred, ch } = place;
    if (state.review && result.sport && result.skip === 'noPair') {
        const compact = compactListing(programme, ch, inferred);
        if (compact) state.hints.push(compact);
        state.missed.push({
            start,
            stop,
            inferred,
            ch,
            kind: result.live ? 'markedLive' : undefined,
            sport: result.sport,
            title: programme.title,
            description: programme.description,
        });
    }
    tally(
        state.stats.skipped,
        result.sport || result.skip === 'duration'
            ? result.skip
            : 'unknownSport'
    );
}

function takeRow(state: ScanState, row: SportsProgrammeRow) {
    // The string bounds are only an index-friendly superset.
    const at = Date.parse(row.start);
    if (at < state.from || at >= state.to) return;
    state.stats.rows++;
    const place = placeRow(state, row);
    if (!place) return;
    const programme = {
        start: place.start,
        stop: place.stop,
        title: row.title,
        category: row.category ?? '',
        description: row.description ?? '',
        channelSport: place.ch.sport,
        allowUnknown: true,
    };
    const result = detect(programme);
    if (result.skip) return skipProgramme(state, place, programme, result);
    const target = result.sport ? state.hits : state.pending;
    target.push({
        ...result,
        ...place,
        title: row.title,
        category: state.review ? programme.category : undefined,
        description: state.review ? programme.description : undefined,
        // Shown to the viewer as is; never read by the matcher.
        detail: state.review ? (row.detail ?? undefined) : undefined,
    } as SportsHit);
}

function closeStats(state: ScanState, borrowed: SportsHit[]) {
    const { stats, hits, pending, seen } = state;
    stats.sportFromAnotherChannel = borrowed.length;
    stats.skipped.unknownSport =
        (stats.skipped.unknownSport ?? 0) + pending.length - borrowed.length;
    for (const hit of borrowed) hits.push(hit);
    for (const hit of hits) {
        tally(stats.fields, hit.field);
        tally(stats.kinds, hit.kind);
        const slot = hit.ch.slots.get(hit.start);
        if (slot && !hit.borrowed) {
            slot.key = hit.key;
            slot.title = hit.title;
        }
    }
    stats.channels = count([...seen], (x) => x.channel);
    stats.sources = count([...seen], (x) => x.source);
}

export function scan(
    db: SportsDb,
    from: Date,
    to: Date,
    {
        linksOnly = false,
        review = false,
        catalog: catalogOptions = {} as SportsCatalogOptions,
    } = {}
) {
    let catalog, context, borrowed: SportsHit[];
    const profileRows: SportsHit[] = [];
    const state: ScanState = {
        from: +from,
        to: +to,
        review,
        hits: [],
        hints: [],
        pending: [],
        missed: [],
        channels: new Map(),
        seen: new Set(),
        stats: {
            rows: 0,
            invalid: 0,
            missingStop: 0,
            inferred: 0,
            skipped: {},
            fields: {},
            kinds: {},
        },
    };
    // One read transaction: the channel list, the catalog and the programmes
    // must describe the same import even while a guide refresh is writing.
    db.exec('BEGIN');
    try {
        state.channels = loadChannels(db, linksOnly, review);
        // One list per channel, shared by every row that names the channel:
        // a later catalog pass refills it without a new programme scan.
        for (const ch of state.channels.values()) ch.matches = [];
        if (review) catalog = matchCatalog(db, state.channels, catalogOptions);
        for (const row of programmeRows(db, linksOnly, from, to)) {
            takeRow(state, row);
        }
        borrowed = resolveUnknownSports(state.hits, state.pending);
        if (review)
            context = contextRows(
                db,
                state.channels,
                state.hits,
                from,
                to,
                profileRows,
                borrowed,
                state.hints
            );
    } finally {
        db.exec('COMMIT');
    }
    closeStats(state, borrowed);
    const { hits, hints, pending } = state;
    const identities = new Set(hits.map((h) => h.identity));
    return {
        stats: state.stats,
        hits,
        missed: state.missed,
        channels: state.seen,
        channelIndex: state.channels,
        from,
        to,
        catalog,
        context,
        profileRows,
        hints: review
            ? hints.concat(pending.filter((p) => identities.has(p.identity)))
            : [],
    };
}

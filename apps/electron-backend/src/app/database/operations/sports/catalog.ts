import type {
    SportsCatalogOptions,
    SportsDb,
    SportsGuideChannel,
} from './sports.types';
import { hiddenSportsChannelTest } from './hidden-channels';
// SQL projects only the fields needed to identify a channel. Provider keys,
// source URLs and the playlist documents stay inside SQLite; an M3U address is
// read to look up hidden channels and never attached to a match.
/** One M3U or Xtream playlist and the guide sources it may use. */
interface CatalogList {
    key: string;
    type: 'M3U' | 'Xtream';
    scoped: number;
    sources: Set<number>;
    disabled: Set<number>;
    entries: number;
}

function playlists(db: SportsDb, channels: Map<number, SportsGuideChannel>) {
    const result = new Map<number, CatalogList>();
    let stalker = 0;
    for (const row of db
        .prepare(
            `SELECT rowid ref,id,type,
        CASE WHEN json_valid(epg_urls) THEN json_array_length(epg_urls)>0 ELSE 0 END scoped
        FROM playlists ORDER BY position IS NULL,position,rowid`
        )
        .iterate() as Iterable<any>) {
        if (row.type === 'stalker') {
            stalker++;
            continue;
        }
        const type = row.type === 'xtream' ? 'Xtream' : 'M3U';
        if (
            type === 'M3U' &&
            !['m3u-url', 'm3u-text', 'm3u-file'].includes(row.type)
        )
            continue;
        result.set(row.ref, {
            key: row.id,
            type,
            scoped: row.scoped,
            sources: new Set(),
            disabled: new Set(),
            entries: 0,
        });
    }
    for (const { owner, ref, enabled } of db
        .prepare(
            `WITH guides AS (
        SELECT min(rowid) ref,source_url FROM epg_channel_sources GROUP BY source_url
    ), scopes AS (
        SELECT p.rowid owner,u.value url,1 enabled FROM playlists p,
         json_each(CASE WHEN json_valid(p.epg_urls) THEN p.epg_urls END) u
        UNION ALL SELECT p.rowid,u.value,0 FROM playlists p,
         json_each(CASE WHEN json_valid(p.disabled_epg_urls) THEN p.disabled_epg_urls END) u
    ) SELECT owner,ref,enabled FROM guides JOIN scopes ON trim(url)=source_url`
        )
        .iterate() as Iterable<any>) {
        const list = result.get(owner),
            source = channels.get(ref)?.source;
        if (list && source)
            (enabled ? list.sources : list.disabled).add(source);
    }
    return { result, stalker };
}

// Keep the document as the authority even when the search index is stale.
// An inline document takes precedence over a moved payload and its metadata.
function m3uRows(db: SportsDb, tables, options) {
    const payload = tables.has('playlist_payloads');
    const meta = tables.has('playlist_document_meta');
    const doc = payload ? 'coalesce(p.payload,d.payload)' : 'p.payload';
    return db
        .prepare(
            `WITH docs AS MATERIALIZED (
        SELECT p.rowid owner,${doc} doc,
        ${meta ? 'CASE WHEN p.payload IS NULL THEN m.meta END' : 'NULL'} meta
        FROM playlists p
        ${payload ? 'LEFT JOIN playlist_payloads d ON d.playlist_id=p.id' : ''}
        ${meta ? 'LEFT JOIN playlist_document_meta m ON m.playlist_id=p.id' : ''}
        WHERE p.type IN ('m3u-url','m3u-file','m3u-text')
    ), prepared AS MATERIALIZED (
        SELECT owner,doc,CASE WHEN json_type(doc,'$.playlist.items')='array'
            THEN '$.playlist.items' ELSE '$.items' END path,
            json_extract(CASE WHEN json_valid(meta) THEN meta ELSE doc END,'$.hiddenGroupTitles') hidden
        FROM docs WHERE json_valid(doc)
    ), items AS (
        SELECT owner, i.value item,hidden
        FROM prepared, json_each(doc,prepared.path) i
        WHERE i.type='object'
    )
    SELECT owner,trim(item->>'$.name') name,trim(item->>'$.tvg.id') guide,
        trim(item->>'$.tvg.name') alias,item->>'$.id' item,
        trim(coalesce(item->>'$.group.title','')) grp,item->>'$.url' address
    FROM items
    WHERE json_type(item,'$.name')='text' AND trim(item->>'$.name')<>''
      AND lower(trim(coalesce(item->>'$.radio',''))) NOT IN ('true','1')
      AND lower(trim(item->>'$.url')) GLOB '*://?*'
      AND lower(substr(trim(item->>'$.url'),1,instr(trim(item->>'$.url'),':')-1))
        IN ('http','https','rtsp','rtmp','udp','rtp','srt')
      AND NOT EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(hidden) THEN hidden END) g
            WHERE trim(g.value)=trim(item->>'$.group.title'))`
        )
        .iterate() as Iterable<any>;
}

function xtreamRows(db: SportsDb, tables, options) {
    if (!tables.has('categories') || !tables.has('content')) return [];
    const mappings = tables.has('epg_channel_mappings');
    return db
        .prepare(
            `SELECT p.rowid owner,trim(c.title) name,trim(c.epg_channel_id) guide,
        c.xtream_id item,k.xtream_id category,
        ${mappings ? 'm.epg_channel_id' : 'NULL'} manual
        FROM content c JOIN categories k ON c.category_id=k.id
        JOIN playlists p ON p.id=k.playlist_id
        ${mappings ? "LEFT JOIN epg_channel_mappings m ON m.channel_key='xtream:'||p.id||':'||c.xtream_id" : ''}
        WHERE p.type='xtream' AND k.type='live' AND c.type='live'
        AND coalesce(k.hidden,0)=0 ${options.lockActive === false ? '' : 'AND coalesce(k.locked,0)=0'}
        AND length(trim(c.title))>0 AND c.xtream_id>0
        AND ((length(trim(p.serverUrl))>0 AND length(trim(p.username))>0 AND length(trim(p.password))>0)
            OR trim(c.direct_source) LIKE 'http://_%' OR trim(c.direct_source) LIKE 'https://_%')`
        )
        .iterate() as Iterable<any>;
}

// Preserve country prefixes, numbers and timeshift suffixes. Names are hints,
// even when a single XMLTV channel owns the matching alias.
function nameKey(value) {
    return (value || '')
        .normalize('NFKC')
        .toLowerCase()
        .replaceAll('ё', 'е')
        .replace(/[\s._|,-]+/gu, ' ')
        .trim()
        .replace(/\s+(?:fhd|hd|4k|uhd|sd|1080p|720p|hevc|h265)$/u, '')
        .trim();
}
function add(index, key, ch) {
    if (!key) return;
    if (!index.has(key)) index.set(key, new Set());
    index.get(key).add(ch);
}

function lookup(
    db: SportsDb,
    channels: Map<number, SportsGuideChannel>,
    tables
) {
    const ids = new Map(),
        names = new Map(),
        manual = new Map();
    for (const { ref, id } of db
        .prepare('SELECT rowid ref,channel_id id FROM epg_channel_sources')
        .iterate() as Iterable<any>) {
        const ch = channels.get(ref);
        if (!ch) continue;
        add(ids, id, ch);
        add(names, nameKey(ch.display), ch);
    }
    if (tables.has('epg_channel_names')) {
        for (const { ref, name } of db
            .prepare(
                `SELECT e.rowid ref,n.display_name name FROM epg_channel_names n
            JOIN epg_channel_sources e USING(channel_id,source_url)`
            )
            .iterate() as Iterable<any>) {
            const ch = channels.get(ref);
            if (ch) add(names, nameKey(name), ch);
        }
    }
    if (tables.has('epg_channel_mappings')) {
        for (const { k, id } of db
            .prepare(
                `SELECT channel_key k,epg_channel_id id FROM epg_channel_mappings
            WHERE channel_key NOT LIKE 'xtream:%' AND channel_key NOT LIKE 'stalker:%'`
            )
            .iterate() as Iterable<any>)
            manual.set(k, id);
    }
    return (list, row) => {
        const override =
            list.type === 'M3U'
                ? manual.get(row.guide || row.name)
                : row.manual;
        const byId = ids.get(override || row.guide);
        let hits = byId;
        if (!hits) {
            // A saved override is authoritative even if its target disappeared.
            if (override) return;
            hits = new Set();
            for (const label of [row.name, row.alias, row.guide]) {
                for (const ch of names.get(nameKey(label)) || []) hits.add(ch);
            }
        }
        const scoped = [...hits].filter(
            (ch) =>
                !list.disabled.has(ch.source) &&
                (!list.scoped || list.sources.has(ch.source))
        );
        if (scoped.length !== 1) return;
        const [ch] = scoped;
        const via = override ? 'manual' : byId ? 'id' : 'name';
        ch.matches ??= [];
        if (
            !ch.matches.some(
                (x) =>
                    x.playlist === list.key &&
                    x.name === row.name &&
                    x.via === via
            )
        )
            ch.matches.push({
                playlist: list.key,
                name: row.name,
                via,
                item: row.item == null ? undefined : String(row.item),
            });
    };
}

// Run inside the existing read transaction. Do not serialize the inventory,
// just attach matches to guide channels and return anonymous list totals.
export function matchCatalog(
    db: SportsDb,
    channels: Map<number, SportsGuideChannel>,
    options: SportsCatalogOptions = {}
) {
    const tables = new Set(
        (
            db
                .prepare(
                    "SELECT name FROM pragma_table_list WHERE type='table'"
                )
                .all() as { name: string }[]
        ).map((t) => t.name)
    );
    if (!tables.has('playlists') || options.withhold)
        return { lists: [], stalker: 0 };
    const lockedGroups = new Map(
        Object.entries(options.lockedM3uGroups ?? {}).map(([id, titles]) => [
            id,
            new Set(titles.map((t) => t.trim())),
        ])
    );
    const { result, stalker } = playlists(db, channels);
    const link = lookup(db, channels, tables);
    const isHidden = hiddenSportsChannelTest(db, tables);
    for (const getRows of [m3uRows, xtreamRows]) {
        for (const row of getRows(db, tables, options)) {
            const list = result.get(row.owner);
            if (!list) continue;
            // M3U group locks live in the renderer's lock store, so the
            // request carries them; Xtream locks are filtered in SQL.
            if (
                row.grp !== undefined &&
                lockedGroups.get(list.key)?.has(row.grp)
            )
                continue;
            if (isHidden(list.key, row)) continue;
            list.entries++;
            link(list, row);
        }
    }
    return {
        lists: [...result.values()].map(({ key, type, entries }) => ({
            key,
            type,
            entries,
        })),
        stalker,
    };
}

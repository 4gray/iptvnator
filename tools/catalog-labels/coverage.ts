import { DatabaseSync } from 'node:sqlite';
import { createCatalogLabelReader } from '../../libs/portal/shared/util/src/lib/catalog-labels';

/**
 * How much of a catalog the language and quality labels can read, per
 * source: `pnpm run labels:coverage <path to iptvnator.db>`.
 *
 * Opens the database read-only and prints counts. Sources are numbered, not
 * named, so the output can be shared.
 */

interface Row {
    readonly playlist: string;
    readonly type: string;
    readonly categoryId: number;
    readonly category: string;
    readonly title: string;
}

/** A tag that is still in front of a cleaned title. */
const UNREAD_TAG =
    /^\s*(?:[[|(]\s*([\p{Lu}\d+-]{1,9})\s*[\]|)]|([\p{Lu}\d+-]{1,9})\s+[-|]\s)/u;
const UNREAD_SHOWN = 6;
const UNREAD_MIN_USES = 20;

const path = process.argv[2];
if (!path) {
    console.error('Usage: pnpm run labels:coverage <path to iptvnator.db>');
    process.exit(1);
}

const database = new DatabaseSync(path, { readOnly: true });
const rows = database
    .prepare(
        `SELECT categories.playlist_id AS playlist, content.type AS type,
                categories.id AS categoryId, categories.name AS category,
                content.title AS title
         FROM content JOIN categories ON categories.id = content.category_id
         WHERE content.type IN ('movie', 'series')
         ORDER BY playlist, content.type`
    )
    .iterate() as unknown as Iterable<Row>;

const catalogs = new Map<string, Row[]>();
for (const row of rows) {
    const key = `${row.playlist}\n${row.type}`;
    const catalog = catalogs.get(key);
    if (catalog) catalog.push(row);
    else catalogs.set(key, [row]);
}
database.close();

const share = (part: number, all: number) =>
    `${((part / all) * 100).toFixed(1)}%`;
const sources = new Map<string, number>();
const report = Array.from(catalogs.values(), (catalog) => {
    const [{ playlist, type }] = catalog;
    if (!sources.has(playlist)) sources.set(playlist, sources.size + 1);
    const reader = createCatalogLabelReader(
        new Map(catalog.map((row) => [row.categoryId, row.category])),
        catalog
    );
    let spoken = 0;
    let subtitled = 0;
    let quality = 0;
    const unread = new Map<string, number>();
    for (const row of catalog) {
        const labels = reader.read(row.title, row.categoryId);
        if (labels.language) spoken++;
        else if (labels.subtitles) subtitled++;
        if (labels.quality) quality++;
        const match = UNREAD_TAG.exec(labels.title);
        const tag = match?.[1] ?? match?.[2];
        if (tag) unread.set(tag, (unread.get(tag) ?? 0) + 1);
    }
    return {
        source: sources.get(playlist),
        type,
        titles: catalog.length,
        language: share(spoken, catalog.length),
        'subtitles only': share(subtitled, catalog.length),
        quality: share(quality, catalog.length),
        'unread tags': Array.from(unread)
            .filter(([, uses]) => uses >= UNREAD_MIN_USES)
            .sort((a, b) => b[1] - a[1])
            .slice(0, UNREAD_SHOWN)
            .map(([tag, uses]) => `${tag} ${uses}`)
            .join(', '),
    };
});
console.table(report);

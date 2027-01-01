import Database from 'better-sqlite3';
import type {
    SourceDefinition,
    XtreamCataloguePage,
    XtreamCatalogueQuery,
} from '@iptvnator/shared/interfaces';
import { xtreamCatalogTimestamp } from '@iptvnator/shared/interfaces/xtream-catalog-timestamp';
import {
    catalogueRow,
    catalogueCategories,
    MAX_CATALOGUE_ROWS,
} from './catalogue-row';
import { StorageRequestError } from './storage-route-errors';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
import { catalogueSelectionFilter } from './catalogue-selection-filter';

export const MAX_INDEX_BYTES = 128 * 1024 * 1024;
export interface CatalogueIndex {
    db: Database.Database;
    bytes: number;
    at: number;
    revision: number;
    key: string;
    categories: XtreamCataloguePage['categories'];
}
const unavailable = () =>
    new StorageRequestError(
        502,
        'invalid_catalogue',
        'Server catalogue unavailable.'
    );
export function buildCatalogueIndex(
    raw: unknown,
    rawCategories: unknown,
    source: SourceDefinition,
    kind: XtreamCatalogueQuery['kind'],
    key: string,
    revision: number,
    now = Date.now()
): CatalogueIndex {
    if (!Array.isArray(raw) || raw.length > MAX_CATALOGUE_ROWS)
        throw unavailable();
    const categories = catalogueCategories(rawCategories);
    const db = new Database(':memory:');
    try {
        const pageSize = db.pragma('page_size', { simple: true }) as number;
        db.pragma(`max_page_count = ${Math.floor(MAX_INDEX_BYTES / pageSize)}`);
        db.exec(
            'CREATE TABLE titles (ordinal INTEGER PRIMARY KEY,titleRank INTEGER,added REAL,category TEXT,providerId TEXT,body TEXT); CREATE VIRTUAL TABLE search USING fts5(title,tokenize="unicode61 remove_diacritics 2");'
        );
        const rows = raw.flatMap((value, i) => {
            const body = catalogueRow(value, kind, source);
            return body
                ? [
                      {
                          body,
                          ordinal: i,
                          title: String(body['name'] ?? body['title']),
                          rank: 0,
                      },
                  ]
                : [];
        });
        if (raw.length && !rows.length) throw unavailable();
        const collator = new Intl.Collator(undefined, {
            numeric: true,
            sensitivity: 'base',
        });
        [...rows]
            .sort(
                (a, b) =>
                    collator.compare(a.title, b.title) || a.ordinal - b.ordinal
            )
            .forEach((row, rank) => (row.rank = rank));
        const insert = db.prepare('INSERT INTO titles VALUES(?,?,?,?,?,?)'),
            fts = db.prepare('INSERT INTO search(rowid,title) VALUES(?,?)');
        db.transaction(() => {
            for (const row of rows) {
                insert.run(
                    row.ordinal,
                    row.rank,
                    xtreamCatalogTimestamp(row.body, kind === 'series', now),
                    String(row.body['category_id'] ?? ''),
                    String(
                        kind === 'series'
                            ? row.body['series_id']
                            : (row.body['stream_id'] ?? row.body['id'])
                    ),
                    JSON.stringify(row.body)
                );
                fts.run(row.ordinal, row.title);
            }
        })();
        db.exec(
            'CREATE INDEX titles_provider ON titles(providerId); CREATE INDEX titles_category ON titles(category); CREATE INDEX titles_title ON titles(titleRank,ordinal); CREATE INDEX titles_recent ON titles(added DESC,ordinal);'
        );
        const bytes =
            (db.pragma('page_count', { simple: true }) as number) * pageSize;
        return { db, bytes, key, revision, at: now, categories };
    } catch {
        db.close();
        throw unavailable();
    }
}
export function cataloguePage(
    index: CatalogueIndex,
    query: XtreamCatalogueQuery,
    stale = false,
    selection?: CategorySelectionSnapshot
): Omit<XtreamCataloguePage, 'sourceEtag'> {
    const words = query.q.match(/[\p{L}\p{N}]+/gu) ?? [];
    const where: string[] = [],
        args: (string | number)[] = [];
    if (query.ids) {
        where.push(
            'providerId IN (' + query.ids.map(() => '?').join(',') + ')'
        );
        args.push(...query.ids);
    }
    if (query.q) {
        if (words.length) {
            where.push(
                'ordinal IN (SELECT rowid FROM search WHERE search MATCH ?)'
            );
            args.push(words.map((word) => '"' + word + '"*').join(' AND '));
        } else where.push('0');
    }
    if (query.category) {
        where.push('category=?');
        args.push(query.category);
    }
    // Exact-ID artwork hydration is not catalogue browsing; keep existing favorites/history intact.
    const visible =
        selection && !query.ids
            ? catalogueSelectionFilter(selection)
            : undefined;
    if (visible?.where) {
        where.push(visible.where);
        args.push(...visible.args);
    }
    const clause = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const order =
        query.sort === 'title'
            ? 'titleRank,ordinal'
            : query.sort === 'provider'
              ? 'ordinal'
              : 'added DESC,ordinal';
    const total = (
        index.db
            .prepare('SELECT count(*) n FROM titles' + clause)
            .get(...args) as { n: number }
    ).n;
    const entries = index.db
        .prepare(
            'SELECT body FROM titles' +
                clause +
                ' ORDER BY ' +
                order +
                ' LIMIT ? OFFSET ?'
        )
        .all(...args, query.limit, query.page * query.limit) as {
        body: string;
    }[];
    return {
        items: entries.map((entry) => {
            const row = JSON.parse(entry.body);
            if (!query.ids) return row;
            // Lookup is for artwork only; never return extra catalogue details.
            return Object.fromEntries(
                Object.entries(row).filter(([key]) =>
                    [
                        'stream_id',
                        'id',
                        'series_id',
                        'name',
                        'title',
                        'stream_icon',
                        'cover',
                    ].includes(key)
                )
            );
        }),
        total,
        page: query.page,
        limit: query.limit,
        categories: query.ids
            ? []
            : visible
              ? index.categories.filter((category) =>
                    visible.enabled(category.id)
                )
              : index.categories,
        revision: index.revision,
        ...(stale ? { stale: true as const } : {}),
        ...(query.ids ? { lookup: true as const } : {}),
    };
}

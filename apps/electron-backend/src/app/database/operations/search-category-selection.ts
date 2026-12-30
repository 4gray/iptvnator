import { eq, sql, type SQL } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { CategorySearchPolicy } from '@iptvnator/shared/interfaces';
import {
    compileCategorySelection,
    parseCategorySelectionSnapshot,
    type CategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import type { AppDatabase } from '../database.types';
import { rawCategoryEvidence } from './xtream-raw-category-evidence';

/** Renderer supplies only freshly verified, active-scope snapshots. Local DB
 * verifies exact provider, source and section; selection never grants access.
 * Explicit missing policy excludes a section instead of falling back to raw. */
export function compileSearchCategoryPolicy(policy?: CategorySearchPolicy) {
    if (policy === undefined || policy.categorySelections === undefined)
        return undefined;
    const key = (sourceId: string, provider: string, section: string) =>
        JSON.stringify([sourceId, provider, section]);
    const snapshots = new Map<
        string,
        ReturnType<typeof compileCategorySelection>
    >();
    const ambiguous = new Set<string>();
    const legacy = new Set<string>();
    const incarnations = new Map<string, string>();
    let context: string | undefined;
    for (const raw of policy.categorySelections) {
        const snapshot = parseCategorySelectionSnapshot(raw);
        const {
            instanceId,
            sourceId,
            sourceIncarnation,
            provider,
            section,
            scope,
        } = snapshot.address;
        const identity = JSON.stringify([instanceId, scope]);
        const existing = incarnations.get(sourceId);
        if (
            (context !== undefined && context !== identity) ||
            (existing !== undefined && existing !== sourceIncarnation)
        ) {
            throw new Error('Inconsistent category selection context');
        }
        context = identity;
        incarnations.set(sourceId, sourceIncarnation);
        const id = key(sourceId, provider, section);
        if (snapshots.has(id)) ambiguous.add(id);
        snapshots.set(id, compileCategorySelection(snapshot));
    }
    for (const item of policy.categorySelectionLegacySources ?? []) {
        if (
            typeof item.sourceId !== 'string' ||
            !item.sourceId ||
            !['xtream', 'm3u'].includes(item.provider) ||
            !['live', 'movie', 'series'].includes(item.section) ||
            (item.provider === 'm3u' && item.section !== 'live')
        ) {
            throw new Error('Invalid legacy category search scope');
        }
        legacy.add(key(item.sourceId, item.provider, item.section));
    }
    return (
        sourceId: string,
        provider: string,
        section: string,
        category: string | undefined,
        hidden: boolean
    ) => {
        const id = key(sourceId, provider, section);
        if (ambiguous.has(id)) return false;
        const selection = snapshots.get(id);
        return selection
            ? (provider !== 'xtream' || category !== undefined) &&
                  selection(category)
            : legacy.has(id) && !hidden;
    };
}

export function singleCategoryPolicy(
    snapshot?: CategorySelectionSnapshot
): CategorySearchPolicy | undefined {
    return snapshot === undefined
        ? undefined
        : { categorySelections: [snapshot] };
}

/** Resolve permitted internal category IDs once, before SQL candidate limits.
 * A single JSON parameter avoids SQLite's bind-variable ceiling for large
 * catalogues. Category reads, unlike media reads, are bounded by group count. */
export async function selectedXtreamCategoryCondition(
    db: AppDatabase,
    policy?: CategorySearchPolicy
): Promise<((alias?: boolean, content?: boolean) => SQL) | undefined> {
    const enabled = compileSearchCategoryPolicy(policy);
    if (!enabled) return undefined;
    const rows = await db
        .select({
            id: schema.categories.id,
            sourceId: schema.categories.playlistId,
            section: schema.categories.type,
            category: schema.categories.rawCategoryId,
            hidden: schema.categories.hidden,
        })
        .from(schema.categories)
        .innerJoin(
            schema.playlists,
            eq(schema.categories.playlistId, schema.playlists.id)
        )
        .where(eq(schema.playlists.type, 'xtream'));
    const linked = new Set(
        policy?.categorySelections?.map((raw) => {
            const { sourceId, provider, section } =
                parseCategorySelectionSnapshot(raw).address;
            return JSON.stringify([sourceId, provider, section]);
        })
    );
    const ids = rows.filter((row) =>
        enabled(
            row.sourceId,
            'xtream',
            row.section === 'movies' ? 'movie' : row.section,
            rawCategoryEvidence(row.category) ?? undefined,
            row.hidden !== false
        )
    );
    const isLinked = (row: (typeof rows)[number]) =>
        linked.has(
            JSON.stringify([
                row.sourceId,
                'xtream',
                row.section === 'movies' ? 'movie' : row.section,
            ])
        );
    const legacyIds = ids.filter((row) => !isLinked(row)).map((row) => row.id);
    const linkedRows = ids
        .filter(isLinked)
        .map((row) => [row.id, row.category]);
    return (alias = false, content = true) => {
        const column = alias ? sql`cat.id` : sql`${schema.categories.id}`;
        const categoryType = alias
            ? sql`cat.type`
            : sql`${schema.categories.type}`;
        const contentType = alias ? sql`c.type` : sql`${schema.content.type}`;
        const categoryRaw = alias
            ? sql`cat.raw_category_id`
            : sql`${schema.categories.rawCategoryId}`;
        const contentRaw = alias
            ? sql`c.raw_category_id`
            : sql`${schema.content.rawCategoryId}`;
        const witness = sql`json_array(${column}, ${categoryRaw}) IN (SELECT value FROM json_each(${JSON.stringify(linkedRows)}))`;
        const legacyCondition = sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(legacyIds)}))`;
        const idCondition = content
            ? sql`(${legacyCondition} OR (${witness} AND ${contentRaw} = ${categoryRaw}))`
            : sql`(${legacyCondition} OR ${witness})`;
        return content
            ? sql`(${idCondition} AND ${contentType} = CASE ${categoryType} WHEN 'movies' THEN 'movie' ELSE ${categoryType} END)`
            : idCondition;
    };
}

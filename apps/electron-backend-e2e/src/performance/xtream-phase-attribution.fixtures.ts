import {
    XTREAM_ATTRIBUTION_PHASE as PHASE,
    type XtreamAttributionPhaseEvent,
    type XtreamPhaseAttributionInput,
} from './xtream-phase-attribution';
import {
    createXtreamFixtureInventoryBuilder as createInventoryBuilder,
    createXtreamFixtureIpcInventory as ipcInventory,
    type XtreamFixtureInventoryBuilder as InventoryBuilder,
} from './xtream-phase-attribution-fixture-builder';
import {
    XTREAM_SCENARIO_ID,
    type XtreamScenarioId,
} from './xtream-benchmark-contract';
import { XTREAM_PHASE_SEMANTIC_TYPE as SEMANTIC } from './xtream-phase-inventory';

export { pair } from './xtream-phase-attribution-fixture-builder';

const CATEGORY_COUNTS = [20, 60, 20] as const;
const CONTENT_COUNTS = [20_000, 60_000, 20_000] as const;
const CATEGORY_SEMANTICS = [
    SEMANTIC.VOD_CATEGORIES,
    SEMANTIC.LIVE_CATEGORIES,
    SEMANTIC.SERIES_CATEGORIES,
] as const;
const CONTENT_SEMANTICS = [
    SEMANTIC.VOD_CONTENT,
    SEMANTIC.LIVE_CONTENT,
    SEMANTIC.SERIES_CONTENT,
] as const;

export function scenarioCapture(
    scenarioId: XtreamScenarioId
): XtreamPhaseAttributionInput {
    const builder = createInventoryBuilder();

    if (scenarioId === XTREAM_SCENARIO_ID.DELETE_LARGE) {
        builder.add(
            PHASE.SQLITE_PLAYLIST_DELETE_COLLECT_IDS,
            'delete-request',
            100_100
        );
        builder.add(
            PHASE.SQLITE_PLAYLIST_DELETE_WRITE_TRANSACTIONS,
            'delete-request',
            100_101
        );
        builder.add(PHASE.STORE_DELETE_ROW, 'delete-store', 1);
        return builder.capture(
            scenarioId,
            ipcInventory({ dbDeletePlaylist: 1 })
        );
    }

    if (scenarioId === XTREAM_SCENARIO_ID.REFRESH_LARGE) {
        addInPlaceRefresh(builder);
        return builder.capture(
            scenarioId,
            ipcInventory({
                dbDeleteXtreamContent: 1,
                dbGetAppPlaylist: 1,
                dbGetCategories: 3,
                dbGetContent: 3,
                dbRestoreXtreamUserData: 1,
                dbSaveCategories: 3,
                dbSaveContent: 3,
                dbUpsertAppPlaylist: 1,
                xtreamRequest: 7,
            })
        );
    }

    if (scenarioId === XTREAM_SCENARIO_ID.BACKGROUND_UI) {
        builder.add(
            PHASE.SQLITE_XTREAM_DELETE_COLLECT_USER_DATA,
            'refresh-delete',
            100_100
        );
        builder.add(
            PHASE.SQLITE_XTREAM_DELETE_WRITE_TRANSACTIONS,
            'refresh-delete',
            100_100
        );
        builder.add(PHASE.STORE_REFRESH_META, 'refresh-meta', 1);
        addPlaylistRead(builder, 'refresh-effect');
        addPlaylistUpsert(builder);
        builder.addProvider('provider-account', SEMANTIC.ACCOUNT);
        addImportFlow(builder);
        addRouteHydration(builder);
        return builder.capture(
            scenarioId,
            ipcInventory({
                dbDeleteXtreamContent: 1,
                dbGetAppPlaylist: 1,
                dbGetCategories: 9,
                dbGetContent: 9,
                dbRestoreXtreamUserData: 1,
                dbSaveCategories: 3,
                dbSaveContent: 3,
                dbUpsertAppPlaylist: 1,
                xtreamRequest: 8,
            })
        );
    }

    addPlaylistUpsert(builder);
    builder.addProvider('provider-account', SEMANTIC.ACCOUNT);
    builder.addProvider('provider-account-route', SEMANTIC.ACCOUNT);
    addCategories(builder);
    if (scenarioId === XTREAM_SCENARIO_ID.CANCEL_IMPORT) {
        builder.add(PHASE.STORE_PUBLISH_CATEGORIES, 'store-categories', 100);
        builder.add(
            PHASE.SQLITE_CONTENT_READ,
            'content-read-vod-pre',
            0,
            SEMANTIC.VOD_CONTENT
        );
        builder.addProvider('provider-content-0', SEMANTIC.VOD_CONTENT);
        builder.add(
            PHASE.SQLITE_CONTENT_CATEGORY_MAP_READ,
            'content-save-vod',
            20,
            SEMANTIC.VOD_CONTENT
        );
        builder.add(
            PHASE.NORMALIZE_CONTENT,
            'content-save-vod',
            20_000,
            SEMANTIC.VOD_CONTENT
        );
        const vodWriteStart = builder.cursor;
        builder.addAt(
            PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS,
            'content-save-vod',
            vodWriteStart,
            6,
            null,
            SEMANTIC.VOD_CONTENT
        );
        builder.addAt(
            PHASE.CANCEL_SESSION,
            'cancel-session',
            vodWriteStart + 2,
            1,
            0
        );
        builder.add(
            PHASE.SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS,
            'cache-clear-live',
            60
        );
        builder.add(
            PHASE.SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS,
            'cache-clear-movie',
            2_020
        );
        builder.add(
            PHASE.SQLITE_XTREAM_CACHE_CLEAR_WRITE_TRANSACTIONS,
            'cache-clear-series',
            20
        );
        builder.add(PHASE.STORE_IMPORT_TERMINAL, 'store-terminal', 0);
        return builder.capture(
            scenarioId,
            ipcInventory({
                dbCancelOperation: 1,
                dbGetCategories: 6,
                dbGetContent: 1,
                dbSaveCategories: 3,
                dbSaveContent: -1,
                dbUpsertAppPlaylist: 1,
                xtreamCancelSession: 1,
                xtreamRequest: 6,
            })
        );
    }

    builder.add(PHASE.STORE_PUBLISH_CATEGORIES, 'store-categories', 100);
    addContentAndStores(builder);
    return builder.capture(
        scenarioId,
        ipcInventory({
            dbGetCategories: 6,
            dbGetContent: 6,
            dbSaveCategories: 3,
            dbSaveContent: 3,
            dbUpsertAppPlaylist: 1,
            xtreamRequest: 8,
        })
    );
}

function addInPlaceRefresh(builder: InventoryBuilder): void {
    CONTENT_SEMANTICS.forEach((content, index) => {
        builder.addProvider(
            `provider-category-${index}`,
            CATEGORY_SEMANTICS[index]
        );
        builder.addProvider(`provider-content-${index}`, content);
    });
    for (const phase of [
        PHASE.SQLITE_XTREAM_DELETE_COLLECT_USER_DATA,
        PHASE.SQLITE_XTREAM_DELETE_WRITE_TRANSACTIONS,
    ]) {
        builder.add(phase, 'refresh-delete', 100_100);
    }
    CONTENT_COUNTS.forEach((count, index) => {
        for (const phase of [
            PHASE.NORMALIZE_CATEGORIES,
            PHASE.SQLITE_CATEGORIES_WRITE_TRANSACTIONS,
        ]) {
            builder.add(
                phase,
                `category-save-${index}`,
                CATEGORY_COUNTS[index],
                CATEGORY_SEMANTICS[index]
            );
        }
        for (const [phase, items] of [
            [PHASE.SQLITE_CONTENT_CATEGORY_MAP_READ, CATEGORY_COUNTS[index]],
            [PHASE.NORMALIZE_CONTENT, count],
            [PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS, count],
        ] as const) {
            builder.add(
                phase,
                `content-save-${index}`,
                items,
                CONTENT_SEMANTICS[index]
            );
        }
    });
    addPlaylistRead(builder, 'refresh-effect');
    addPlaylistUpsert(builder);
    addRouteHydration(builder);
}

function addImportFlow(builder: InventoryBuilder): void {
    addCategories(builder);
    builder.add(PHASE.STORE_PUBLISH_CATEGORIES, 'store-categories', 100);
    addContentAndStores(builder);
}

function addRouteHydration(builder: InventoryBuilder): void {
    builder.addProvider('provider-account-route', SEMANTIC.ACCOUNT);
    CATEGORY_COUNTS.forEach((count, index) => {
        builder.add(
            PHASE.SQLITE_CATEGORIES_READ,
            `category-read-${index}-route`,
            count,
            CATEGORY_SEMANTICS[index]
        );
    });
    builder.add(PHASE.STORE_PUBLISH_CATEGORIES, 'store-categories-route', 100);
    const storePhases = [
        PHASE.STORE_PUBLISH_VOD,
        PHASE.STORE_PUBLISH_LIVE,
        PHASE.STORE_PUBLISH_SERIES,
    ] as const;
    CONTENT_COUNTS.forEach((count, index) => {
        builder.add(
            PHASE.SQLITE_CONTENT_READ,
            `content-read-${index}-route`,
            count,
            CONTENT_SEMANTICS[index]
        );
        builder.add(
            storePhases[index],
            `store-${CONTENT_SEMANTICS[index]}-route`,
            count,
            CONTENT_SEMANTICS[index]
        );
    });
    builder.add(PHASE.STORE_IMPORT_TERMINAL, 'store-terminal-route', 100_000);
}

function addPlaylistRead(builder: InventoryBuilder, id: string): void {
    const requestId = `playlist-get-${id}`;
    builder.add(PHASE.SQLITE_GENERIC_READ, requestId, 1);
    builder.add(PHASE.DESERIALIZE_PLAYLIST, requestId, 1);
}

function addPlaylistUpsert(builder: InventoryBuilder): void {
    builder.add(PHASE.SERIALIZE_PLAYLIST, 'playlist-upsert', 1);
    builder.add(PHASE.SQLITE_GENERIC_WRITE, 'playlist-upsert', 1);
}

function addCategories(builder: InventoryBuilder): void {
    CATEGORY_COUNTS.forEach((_count, index) => {
        builder.add(
            PHASE.SQLITE_CATEGORIES_READ,
            `category-read-${index}-pre`,
            0,
            CATEGORY_SEMANTICS[index]
        );
    });
    CATEGORY_COUNTS.forEach((_count, index) => {
        builder.addProvider(
            `provider-category-${index}`,
            CATEGORY_SEMANTICS[index]
        );
    });
    CATEGORY_COUNTS.forEach((count, index) => {
        builder.add(
            PHASE.NORMALIZE_CATEGORIES,
            `category-save-${index}`,
            count,
            CATEGORY_SEMANTICS[index]
        );
        builder.add(
            PHASE.SQLITE_CATEGORIES_WRITE_TRANSACTIONS,
            `category-save-${index}`,
            count,
            CATEGORY_SEMANTICS[index]
        );
        builder.add(
            PHASE.SQLITE_CATEGORIES_READ,
            `category-read-${index}-post`,
            count,
            CATEGORY_SEMANTICS[index]
        );
    });
}

function addContentAndStores(builder: InventoryBuilder): void {
    const storePhases = [
        PHASE.STORE_PUBLISH_VOD,
        PHASE.STORE_PUBLISH_LIVE,
        PHASE.STORE_PUBLISH_SERIES,
    ] as const;
    const storeIds = ['store-vod', 'store-live', 'store-series'] as const;
    CONTENT_COUNTS.forEach((count, index) => {
        builder.add(
            PHASE.SQLITE_CONTENT_READ,
            `content-read-${index}-pre`,
            0,
            CONTENT_SEMANTICS[index]
        );
        builder.addProvider(
            `provider-content-${index}`,
            CONTENT_SEMANTICS[index]
        );
        builder.add(
            PHASE.SQLITE_CONTENT_CATEGORY_MAP_READ,
            `content-save-${index}`,
            CATEGORY_COUNTS[index],
            CONTENT_SEMANTICS[index]
        );
        builder.add(
            PHASE.NORMALIZE_CONTENT,
            `content-save-${index}`,
            count,
            CONTENT_SEMANTICS[index]
        );
        builder.add(
            PHASE.SQLITE_CONTENT_WRITE_TRANSACTIONS,
            `content-save-${index}`,
            count,
            CONTENT_SEMANTICS[index]
        );
        builder.add(
            PHASE.SQLITE_CONTENT_READ,
            `content-read-${index}-post`,
            count,
            CONTENT_SEMANTICS[index]
        );
        builder.add(
            storePhases[index],
            storeIds[index],
            count,
            CONTENT_SEMANTICS[index]
        );
    });
    builder.add(PHASE.STORE_IMPORT_TERMINAL, 'store-terminal', 100_000);
}

export function removePair(
    events: readonly XtreamAttributionPhaseEvent[],
    phase: string,
    correlationId: string
): XtreamAttributionPhaseEvent[] {
    return events.filter(
        (event) =>
            event.phase !== phase || event.correlationId !== correlationId
    );
}

export function lastStoreEnd(
    events: readonly XtreamAttributionPhaseEvent[]
): number {
    return Math.max(
        ...events
            .filter(
                (event) =>
                    event.boundary === 'end' && event.phase.startsWith('store.')
            )
            .map((event) => event.epochMs)
    );
}

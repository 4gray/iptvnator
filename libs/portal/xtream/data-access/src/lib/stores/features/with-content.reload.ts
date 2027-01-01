import { patchState } from '@ngrx/signals';
import {
    XtreamLiveStream,
    XtreamSerieItem,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import { ParentalLockService } from '@iptvnator/services';
import { ContentType } from '../../xtream-state';
import { isCurrentCachedHydrationContext } from './with-content.cache';
import {
    getCredentialsFromStore,
    getPortalStore,
    XtreamContentRuntime,
} from './with-content.context';
import { asCachedContent } from './with-content.state';

// A reload publishes only while its playlist is still the open
// one: the store is shared, and rows read for playlist A must
// not land in it after the user switched to playlist B.
const publishWhileCurrent =
    (
        runtime: XtreamContentRuntime,
        playlistId: string,
        shouldPublish: () => boolean
    ) =>
    (): boolean =>
        getPortalStore(runtime).playlistId?.() === playlistId &&
        shouldPublish();

/**
 * Empties every catalog list at once — the parental lock
 * relocking must not leave rows read while unlocked on
 * screen for the duration of the filtered reload. Load
 * states and import bookkeeping are untouched; the reload
 * refills the lists.
 */
export function withholdCatalog(runtime: XtreamContentRuntime): void {
    // Before any reload is awaited: an initial hydration
    // still in flight read its rows under the previous lock
    // state, and must not publish them while the category
    // reload runs. The deferred reload refills afterwards.
    if (!runtime.store.isContentInitialized()) {
        runtime.reloadAfterInitialization = true;
    }
    patchState(runtime.store, {
        areCategoriesWithheld: true,
        liveCategories: [],
        vodCategories: [],
        serialCategories: [],
        liveStreams: [],
        vodStreams: [],
        serialStreams: [],
        catalogHead: null,
    });
}

export async function reloadLiveCatalog(
    runtime: XtreamContentRuntime,
    playlistId: string
): Promise<boolean> {
    const context = getCredentialsFromStore(runtime);
    if (context?.playlistId !== playlistId) return false;
    const generation = runtime.cachedHydrationGeneration;
    const parentalLock = runtime.injector.get(ParentalLockService);
    const lockVersion = parentalLock.version();
    const [liveCategories, content] = await Promise.all([
        runtime.dataSource.getCachedCategories(playlistId, 'live'),
        runtime.dataSource.getCachedContent(playlistId, 'live'),
    ]);
    if (
        !isCurrentCachedHydrationContext(runtime, playlistId, generation) ||
        parentalLock.version() !== lockVersion
    )
        return false;
    patchState(runtime.store, {
        liveCategories,
        liveStreams: asCachedContent<XtreamLiveStream>(content),
    });
    return true;
}

/**
 * @param shouldPublish answered right before each state
 * patch; false drops the read (the caller's lock version
 * moved on while it was in flight).
 */
export async function reloadCategories(
    runtime: XtreamContentRuntime,
    shouldPublishArg: () => boolean = () => true
): Promise<void> {
    const ctx = getCredentialsFromStore(runtime);
    if (!ctx) return;
    if (
        runtime.activeInitializationPromise &&
        !runtime.store.isContentInitialized()
    ) {
        runtime.reloadAfterInitialization = true;
        runtime.deferredPublishGuard = shouldPublishArg;
        return;
    }
    const shouldPublish = publishWhileCurrent(
        runtime,
        ctx.playlistId,
        shouldPublishArg
    );

    try {
        const [live, vod, series] = await Promise.all([
            runtime.dataSource.getCategories(
                ctx.playlistId,
                ctx.credentials,
                'live'
            ),
            runtime.dataSource.getCategories(
                ctx.playlistId,
                ctx.credentials,
                'vod'
            ),
            runtime.dataSource.getCategories(
                ctx.playlistId,
                ctx.credentials,
                'series'
            ),
        ]);

        if (!shouldPublish()) return;
        patchState(runtime.store, {
            areCategoriesWithheld: false,
            liveCategories: live,
            vodCategories: vod,
            vodCategoriesPlaylistId: ctx.playlistId,
            serialCategories: series,
        });
    } catch (error) {
        // Fail closed: the lists on screen were read under
        // the previous lock state, so keeping them would
        // keep locked category names visible. They are
        // rebuilt by the next category load.
        runtime.logger.error('Error reloading categories', error);
        if (!shouldPublish()) return;
        patchState(runtime.store, {
            liveCategories: [],
            vodCategories: [],
            serialCategories: [],
        });
    }
}

/**
 * Re-reads the already imported streams from the data source
 * cache without touching the import bookkeeping. Used when
 * the parental lock flips: the SQLite worker (Electron) and
 * the PWA data source filter locked categories at read time,
 * so the in-memory catalog must be rebuilt from them.
 */
export async function reloadCachedContent(
    runtime: XtreamContentRuntime,
    shouldPublishArg: () => boolean = () => true
): Promise<void> {
    const ctx = getCredentialsFromStore(runtime);
    if (!ctx) {
        return;
    }
    if (!runtime.store.isContentInitialized()) {
        // The initial hydration is still publishing rows it
        // read under the previous lock state: withhold those
        // and reload once it has settled.
        runtime.reloadAfterInitialization = true;
        runtime.deferredPublishGuard = shouldPublishArg;
        return;
    }
    const shouldPublish = publishWhileCurrent(
        runtime,
        ctx.playlistId,
        shouldPublishArg
    );
    const loadStates = runtime.store.contentLoadStateByType();
    // Each type on its own: one failing read must neither
    // skip the remaining types nor keep its own rows, which
    // were read under the previous lock state. A failed type
    // is emptied and set back to `idle`, so the next visit
    // loads it again (filtered) instead of showing a gap.
    const failed: ContentType[] = [];
    if (loadStates.live === 'ready') {
        try {
            const live = (await runtime.dataSource.getContent(
                ctx.playlistId,
                ctx.credentials,
                'live'
            )) as XtreamLiveStream[];
            if (!shouldPublish()) return;
            patchState(runtime.store, { liveStreams: live });
        } catch (error) {
            runtime.logger.error('Error reloading live streams', error);
            if (!shouldPublish()) return;
            patchState(runtime.store, { liveStreams: [] });
            failed.push('live');
        }
    }
    if (loadStates.vod === 'ready') {
        try {
            const vod = (await runtime.dataSource.getContent(
                ctx.playlistId,
                ctx.credentials,
                'movie'
            )) as XtreamVodStream[];
            if (!shouldPublish()) return;
            patchState(runtime.store, {
                vodStreams: vod,
                vodStreamsPlaylistId: ctx.playlistId,
            });
        } catch (error) {
            runtime.logger.error('Error reloading VOD streams', error);
            if (!shouldPublish()) return;
            patchState(runtime.store, { vodStreams: [] });
            failed.push('vod');
        }
    }
    if (loadStates.series === 'ready') {
        try {
            const series = (await runtime.dataSource.getContent(
                ctx.playlistId,
                ctx.credentials,
                'series'
            )) as XtreamSerieItem[];
            if (!shouldPublish()) return;
            patchState(runtime.store, { serialStreams: series });
        } catch (error) {
            runtime.logger.error('Error reloading series', error);
            if (!shouldPublish()) return;
            patchState(runtime.store, { serialStreams: [] });
            failed.push('series');
        }
    }
    if (failed.length > 0 && shouldPublish()) {
        const next = { ...runtime.store.contentLoadStateByType() };
        for (const type of failed) {
            next[type] = 'idle';
        }
        patchState(runtime.store, { contentLoadStateByType: next });
    }
}

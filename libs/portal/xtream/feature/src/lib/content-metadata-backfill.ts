import { Signal, effect } from '@angular/core';
import { ContentMetadataPatch } from '@iptvnator/shared/interfaces';
import {
    XtreamDetailMetadataSource,
    xtreamContentMetadataKey,
    xtreamDetailContentMetadata,
    type NativeXtreamMovieIdentity,
} from '@iptvnator/portal/xtream/data-access';

type ResolveContentMetadata = (
    patch: ContentMetadataPatch
) => Promise<NativeXtreamMovieIdentity | null>;

/** What the backfill needs off the store, kept structural to avoid a cycle */
interface ContentMetadataBackfillStore {
    currentPlaylist: Signal<{ id: string } | null | undefined>;
    checkFavoriteStatus?(
        xtreamId: number,
        playlistId: string,
        contentType: 'movie' | 'series',
        identity?: ContentMetadataPatch
    ): Promise<void>;
    backfillContentMetadata(input: {
        xtreamId: number | string;
        contentType: 'live' | 'movie' | 'series';
        playlist: Signal<{ id: string } | null | undefined>;
        patch: ContentMetadataPatch;
        contentId?: number;
    }): Promise<void>;
}

/**
 * Hand back to the `content` row what this detail view learned about the
 * item — its backdrop, and the identity a dashboard lookup needs to repeat
 * this view's TMDB query instead of rebuilding a weaker one from the title.
 *
 * Registers an effect, so it must be called from an injection context.
 *
 * The VOD and series detail views differ only in where they read the id and
 * the detail payload from, so they share this rather than each keeping a
 * copy: both are near the file-size limit, and a duplicated effect is how the
 * guard below drifts apart between them.
 */
export function registerContentMetadataBackfill(options: {
    store: ContentMetadataBackfillStore;
    contentType: 'movie' | 'series';
    playlistId: () => string | null | undefined;
    xtreamId: () => number;
    info: () => XtreamDetailMetadataSource | null | undefined;
    resolvePatch?: () => ResolveContentMetadata | undefined;
}): void {
    let lastKey: string | null = null;
    let lastResolve: ResolveContentMetadata | undefined;

    effect((onCleanup) => {
        const playlistId = options.playlistId();
        const xtreamId = options.xtreamId();
        const patch = xtreamDetailContentMetadata(options.info());
        const resolve = options.resolvePatch?.();

        if (
            !playlistId ||
            !Number.isFinite(xtreamId) ||
            xtreamId <= 0 ||
            !patch
        ) {
            lastKey = null;
            return;
        }

        // Keyed on the WHOLE patch: this re-runs as enrichment fills the TMDB
        // id in, and a key built from the backdrop alone would suppress the
        // write carrying the id that arrives moments later.
        const key = `${playlistId}:${xtreamId}:${xtreamContentMetadataKey(patch)}`;
        if (lastKey === key && lastResolve === resolve) {
            return;
        }

        lastKey = null;
        let active = true;
        onCleanup(() => {
            active = false;
        });
        const isCurrent = () =>
            active &&
            options.playlistId() === playlistId &&
            options.xtreamId() === xtreamId;
        void (async () => {
            const selection = resolve
                ? await resolve(patch)
                : { identity: patch };
            if (!selection || !isCurrent()) return;
            const { identity, row } = selection;
            try {
                await options.store.backfillContentMetadata({
                    xtreamId,
                    contentType: options.contentType,
                    playlist: options.store.currentPlaylist,
                    patch: {
                        ...patch,
                        tmdbId: identity.tmdbId,
                        ...(selection.corroboratingCatalogYear !== undefined
                            ? {
                                  corroboratingCatalogYear:
                                      selection.corroboratingCatalogYear,
                              }
                            : {}),
                    },
                    ...(row ? { contentId: row.id } : {}),
                });
            } catch {
                // Optional metadata storage can fail; still refresh from persisted state.
                if (row && row.release_year == null) return;
            }
            if (!isCurrent()) return;
            lastKey = key;
            lastResolve = resolve;
            await options.store.checkFavoriteStatus?.(
                xtreamId,
                playlistId,
                options.contentType,
                identity
            );
        })().catch(() => {
            /* Keep optional detail enrichment non-blocking. */
        });
    });
}

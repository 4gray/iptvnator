import { patchState } from '@ngrx/signals';
import { categorySelectionClientFor } from '@iptvnator/services/category-selection';
import { capturePersonalScopeGuard } from '@iptvnator/services/profiles/active-scope';
import { ContentType } from '../../xtream-state';
import { getPortalStore, XtreamContentRuntime } from './with-content.context';
import { toStreamType } from './with-content.state';
import { CATALOG_INITIAL_WINDOW } from './with-selection.models';

/**
 * Kill switch: `off` shows the catalog only once the whole saved list has
 * been read, as before. Registered, remove by 0.29.
 */
const HEAD_KILL_SWITCH = 'iptvnator.xtreamCatalogHead';

/** A hidden window paints no frame; the list read must not wait for one. */
const PAINT_WAIT_LIMIT_MS = 100;

function readsCatalogHead(): boolean {
    try {
        return localStorage.getItem(HEAD_KILL_SWITCH) !== 'off';
    } catch {
        return true;
    }
}

/** The provisional read and its publication use one captured policy owner. */
async function prepareCatalogHeadPolicy(
    runtime: XtreamContentRuntime,
    playlistId: string,
    section: 'movie' | 'series'
) {
    const target = {
        sourceId: playlistId,
        provider: 'xtream' as const,
        section,
    };
    const requireScope = capturePersonalScopeGuard();
    const client = categorySelectionClientFor(runtime.injector);
    const linked = client?.supports(playlistId) === true;
    if (linked) await client!.read(target);
    const stamp = linked
        ? (client!.catalogHeadStamp(target) ?? undefined)
        : undefined;
    if (linked && !stamp) return undefined;
    const isCurrent = () => {
        requireScope();
        const current = categorySelectionClientFor(runtime.injector);
        return (
            (current?.supports(playlistId) === true) === linked &&
            (!linked || current?.catalogHeadStamp(target) === stamp)
        );
    };
    return { stamp, isCurrent };
}

/**
 * Publishes the first page of a saved movie or series list ahead of the list
 * itself: the list of a large source takes long enough to read, copy between
 * processes and sort that the screen would otherwise wait for all of it to
 * show fifty cards. Answers whether a page was published.
 *
 * Nothing is published while parked favorites wait to be replayed (their
 * hidden categories are not applied yet), after the parental lock changed
 * under this load, or when the open source is no longer the one asked for.
 * A failed read is not an error of the load: the list read that follows
 * reports its own.
 */
export async function publishCatalogHead(
    runtime: XtreamContentRuntime,
    playlistId: string,
    type: ContentType
): Promise<boolean> {
    const { dataSource, store } = runtime;
    if (
        type === 'live' ||
        !runtime.usesSqlite ||
        !dataSource.getContentHead ||
        !readsCatalogHead() ||
        store.isPendingRestoreBlocked() ||
        runtime.reloadAfterInitialization ||
        store.contentLoadStateByType()[type] !== 'loading'
    ) {
        return false;
    }

    let categorySelectionStamp: string | undefined;
    let items: Awaited<ReturnType<typeof dataSource.getContentHead>>;
    try {
        const section = toStreamType(type) as 'movie' | 'series';
        const policy = await prepareCatalogHeadPolicy(
            runtime,
            playlistId,
            section
        );
        if (!policy?.isCurrent()) return false;
        categorySelectionStamp = policy.stamp;
        items = await dataSource.getContentHead(
            playlistId,
            section,
            CATALOG_INITIAL_WINDOW
        );
        if (!policy.isCurrent()) return false;
    } catch (error) {
        runtime.logger.warn('Catalog first page was not read', error);
        return false;
    }

    if (
        items.length === 0 ||
        runtime.reloadAfterInitialization ||
        getPortalStore(runtime).playlistId?.() !== playlistId ||
        store.contentLoadStateByType()[type] !== 'loading'
    ) {
        return false;
    }
    patchState(store, {
        catalogHead: {
            playlistId,
            type,
            items,
            ...(categorySelectionStamp ? { categorySelectionStamp } : {}),
        },
    });
    return true;
}

/**
 * Resolves once the frame that shows the published page has been produced,
 * so that the list read starts behind it instead of beside it.
 */
export function afterCatalogHeadPaint(): Promise<void> {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, PAINT_WAIT_LIMIT_MS);
        if (typeof requestAnimationFrame !== 'function') return;
        requestAnimationFrame(() =>
            setTimeout(() => {
                clearTimeout(timer);
                resolve();
            })
        );
    });
}

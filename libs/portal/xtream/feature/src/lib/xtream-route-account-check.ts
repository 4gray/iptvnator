import type {
    PortalStatusType,
    XtreamCachedContentScope,
} from '@iptvnator/portal/xtream/data-access';
import type { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import {
    isCachedFirstEnabled,
    toContentInitBlockReason,
} from './xtream-route-sections';

/**
 * Asks the portal for the account status and settles the block reason.
 * The saved catalog does not need that answer, so `startContent` (set for
 * sections that read the catalog) runs first; anything remote in it waits
 * for the promise it is given.
 */
export async function checkXtreamAccount(
    store: InstanceType<typeof XtreamStore>,
    cacheScope: XtreamCachedContentScope | null,
    startContent: ((accountActive: Promise<boolean>) => Promise<void>) | null
): Promise<{
    portalStatus: PortalStatusType;
    canUseCachedContent: boolean;
    earlyInit: Promise<void> | null;
}> {
    await store.fetchXtreamPlaylist();
    const statusCheck = store.checkPortalStatus();
    const earlyInit =
        startContent && isCachedFirstEnabled()
            ? startContent(statusCheck.then((status) => status === 'active'))
            : null;
    const portalStatus = await statusCheck;
    // A refused start settles here, before its block reason could
    // overwrite the one chosen below.
    if (portalStatus !== 'active') await earlyInit;
    const canUseCachedContent =
        portalStatus !== 'active' && cacheScope
            ? store.isCachedContentScopeReady(cacheScope) ||
              (await store.hasUsableOfflineCache(cacheScope))
            : false;
    const nextBlockReason = canUseCachedContent
        ? null
        : toContentInitBlockReason(portalStatus);
    if (
        nextBlockReason !== null ||
        store.contentInitBlockReason() !== 'cancelled'
    ) {
        store.setContentInitBlockReason(nextBlockReason);
    }
    return { portalStatus, canUseCachedContent, earlyInit };
}

import { inject, resource } from '@angular/core';
import {
    signalStoreFeature,
    withComputed,
    withMethods,
    withProps,
    withState,
} from '@ngrx/signals';
import { injectChannelVisibility } from '@iptvnator/m3u-state';
import { createLogger } from '@iptvnator/portal/shared/util';
import {
    DataService,
    ParentalLockService,
    SettingsStore,
} from '@iptvnator/services';
import { StalkerItvCacheService } from '../../stalker-itv-cache.service';
import { StalkerPortalRepairService } from '../../stalker-portal-repair.service';
import { StalkerSessionService } from '../../stalker-session.service';
import {
    loadStalkerCategories,
    stalkerCategoryParams,
} from './with-stalker-content.categories';
import {
    stalkerCatalogComputed,
    stalkerItvComputed,
} from './with-stalker-content.computed';
import { stalkerContentMethods } from './with-stalker-content.methods';
import {
    loadStalkerContentPage,
    stalkerContentParams,
} from './with-stalker-content.page';
import {
    createStalkerContentRuntime,
    restoreCatalogSimilarReturn,
    saveCatalogSimilarReturn,
} from './with-stalker-content.runtime';
import {
    initialContentState,
    StalkerContentResourceStoreContract,
    StalkerContentState,
} from './with-stalker-content.state';

export type { StalkerContentState } from './with-stalker-content.state';

/**
 * Stalker categories, the paged catalog and Live TV channels. The work
 * lives in the with-stalker-content.* files next to this one; the two
 * resource loaders share one runtime object (paging bookkeeping).
 */
export function withStalkerContent() {
    const logger = createLogger('withStalkerContent');

    return signalStoreFeature(
        withState<StalkerContentState>(initialContentState),
        withProps(
            (
                store,
                dataService = inject(DataService),
                stalkerSession = inject(StalkerSessionService),
                portalRepair = inject(StalkerPortalRepairService),
                itvCache = inject(StalkerItvCacheService),
                parentalLock = inject(ParentalLockService),
                settings = inject(SettingsStore)
            ) => {
                const runtime = createStalkerContentRuntime({
                    store: store as typeof store &
                        StalkerContentResourceStoreContract,
                    logger,
                    dataService,
                    stalkerSession,
                    portalRepair,
                    itvCache,
                    parentalLock,
                    localCatalog: () => settings.stalkerCatalogLab?.(),
                });
                const props = {
                    saveCatalogSimilarReturn: (navigationId: number): boolean =>
                        saveCatalogSimilarReturn(runtime, navigationId),
                    restoreCatalogSimilarReturn: (navigationId: number): void =>
                        restoreCatalogSimilarReturn(
                            runtime,
                            navigationId,
                            (rows) => props.getContentResource.set(rows)
                        ),
                    categoryResource: resource({
                        params: () => stalkerCategoryParams(runtime),
                        loader: ({ params, abortSignal }) =>
                            loadStalkerCategories(runtime, params, abortSignal),
                    }),
                    getContentResource: resource({
                        params: () => stalkerContentParams(runtime),
                        loader: ({ params, abortSignal }) =>
                            loadStalkerContentPage(
                                runtime,
                                params,
                                abortSignal
                            ),
                    }),
                };
                return props;
            }
        ),
        withComputed((contentStore) => {
            const store = contentStore as typeof contentStore &
                StalkerContentResourceStoreContract;
            const deps = {
                store,
                itvCache: inject(StalkerItvCacheService),
                parentalLock: inject(ParentalLockService),
                channelVisibility: injectChannelVisibility(
                    () => store.currentPlaylist()?._id
                ),
            };
            return {
                ...stalkerItvComputed(deps),
                ...stalkerCatalogComputed(deps),
            };
        }),
        withMethods((store) =>
            stalkerContentMethods({
                store: store as typeof store &
                    StalkerContentResourceStoreContract,
                itvCache: inject(StalkerItvCacheService),
                dataService: inject(DataService),
                parentalLock: inject(ParentalLockService),
            })
        )
    );
}

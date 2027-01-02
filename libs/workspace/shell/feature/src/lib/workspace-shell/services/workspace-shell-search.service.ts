import { computed, inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { stalkerCategoryLabelText } from '@iptvnator/portal/stalker/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { injectTranslationTick } from '@iptvnator/services/translation-tick';
import { GLOBAL_SEARCH_MIN_LENGTH } from '@iptvnator/shared/interfaces';
import { WorkspaceSearchCapability } from '@iptvnator/workspace/shell/util';
import { SettingsSearchService } from '@iptvnator/workspace/shell/util/settings-search';
import {
    SEARCH_LOADED_ONLY_STATUS,
    SEARCH_PLAYLIST_PLACEHOLDER,
    SEARCH_SETTINGS_PLACEHOLDER,
} from './helpers/workspace-shell-constants';
import {
    resolveSearchPlaceholderKey,
    resolveSearchScopeLabel,
} from './helpers/workspace-shell-search-labels';
import { isWorkspaceGlobalSearchablePlaylist } from './helpers/workspace-shell-searchable-playlists';
import { resolveDashboardSearchCapability } from './helpers/workspace-shell-dashboard-search';
import { clearCategoryScope } from '../../workspace-context-panel/workspace-context-panel-route.utils';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';
import { WorkspaceShellSearchSyncService } from './workspace-shell-search-sync.service';
import { WorkspacePortalStoresService } from './portal-stores/workspace-portal-stores.service';

@Injectable()
export class WorkspaceShellSearchService {
    private readonly router = inject(Router);
    // `null` until a route of that provider loads it: no category is
    // selected and no full channel list is cached then.
    private readonly portalStores = inject(WorkspacePortalStoresService);
    private readonly xtreamStore = this.portalStores.xtream;
    private readonly stalkerStore = this.portalStores.stalker;
    private readonly translate = inject(TranslateService);
    private readonly runtime = inject(RuntimeCapabilitiesService);
    private readonly routeState = inject(WorkspaceShellRouteStateService);
    private readonly searchSync = inject(WorkspaceShellSearchSyncService);
    private readonly settingsSearch = inject(SettingsSearchService);

    private readonly languageTick = injectTranslationTick();

    /** A source the global search can query in this runtime. */
    private readonly canLaunchGlobalSearch = computed(() =>
        this.routeState
            .playlists()
            .some((playlist) =>
                isWorkspaceGlobalSearchablePlaylist(
                    playlist,
                    this.runtime.supportsXtreamSqliteDataSource
                )
            )
    );

    /**
     * Stalker live search is "loaded only" (limited to fetched pages) unless
     * the full ITV channel list is cached. ITV with the full list active
     * covers everything; radio always pages, so it stays degraded.
     */
    private isStalkerLiveSearchPaged(section: string | null): boolean {
        return (
            (section === 'itv' && !this.stalkerStore()?.itvFullListActive()) ||
            section === 'radio'
        );
    }

    /** No selected category means the grid lists every item. */
    private xtreamScopeCategory(section: string | null) {
        const store = this.xtreamStore();
        return store?.selectedCategoryId()
            ? store.getSelectedCategory()
            : {
                  name: this.translateText(
                      section === 'live'
                          ? 'CHANNELS.ALL_CHANNELS'
                          : 'PORTALS.ALL_CATEGORIES'
                  ),
              };
    }

    readonly searchQuery = this.searchSync.searchQuery;
    readonly appliedSearchQuery = this.searchSync.appliedSearchQuery;
    readonly searchCapability = computed<WorkspaceSearchCapability>(() => {
        this.languageTick();

        const route = this.routeState.currentRoute();
        const context = route.context;
        const section = route.section;
        const appliedQuery = this.appliedSearchQuery().trim();

        // Settings search filters an in-memory index of setting rows (see
        // SettingsSearchService); the settings page reads the term from `q`.
        if (route.kind === 'settings') {
            return {
                enabled: true,
                behavior: 'local-filter',
                context: null,
                section: null,
                searchMode: 'local-filter',
                placeholderKey: SEARCH_SETTINGS_PLACEHOLDER,
                scopeLabel: '',
                statusLabel: '',
                minLength: 1,
                advancedRouteTarget: null,
            };
        }

        if (route.kind === 'dashboard') {
            const xtreamContext = this.routeState.dashboardXtreamContext();
            return resolveDashboardSearchCapability({
                xtreamContext,
                section,
                canLaunchGlobalSearch: this.canLaunchGlobalSearch(),
                xtreamScopeLabel: xtreamContext
                    ? this.translateText('WORKSPACE.SHELL.RAIL_SEARCH')
                    : '',
            });
        }

        if (route.kind === 'global-search') {
            const hasSearchablePlaylists = this.canLaunchGlobalSearch();

            return {
                enabled: hasSearchablePlaylists,
                behavior: hasSearchablePlaylists ? 'remote-search' : 'disabled',
                context: null,
                section: null,
                searchMode: hasSearchablePlaylists ? 'remote-search' : 'none',
                placeholderKey: 'WORKSPACE.SHELL.SEARCH_GLOBAL_PLACEHOLDER',
                scopeLabel: this.translateText(
                    'WORKSPACE.SHELL.RAIL_GLOBAL_SEARCH'
                ),
                statusLabel: '',
                minLength: hasSearchablePlaylists
                    ? GLOBAL_SEARCH_MIN_LENGTH
                    : 0,
                advancedRouteTarget: null,
            };
        }

        if (route.searchMode === 'none') {
            return {
                enabled: false,
                behavior: 'disabled',
                context,
                section,
                searchMode: route.searchMode,
                placeholderKey: SEARCH_PLAYLIST_PLACEHOLDER,
                scopeLabel: '',
                statusLabel: '',
                minLength: 0,
                advancedRouteTarget: null,
            };
        }

        const isDegradedStalkerLive =
            context?.provider === 'stalker' &&
            appliedQuery.length > 0 &&
            this.isStalkerLiveSearchPaged(section);
        const behavior = isDegradedStalkerLive
            ? 'degraded-loaded-only'
            : route.searchMode;
        const remoteMinLength =
            context?.provider === 'stalker' && section === 'search'
                ? GLOBAL_SEARCH_MIN_LENGTH
                : 3;

        return {
            enabled: true,
            behavior,
            context,
            section,
            searchMode: route.searchMode,
            placeholderKey: resolveSearchPlaceholderKey(
                route.kind,
                context,
                section
            ),
            scopeLabel: resolveSearchScopeLabel({
                kind: route.kind,
                context,
                section,
                translate: (key, params) => this.translateText(key, params),
                xtreamCategory: this.xtreamScopeCategory(section),
                // This computed reads the language tick, so the every-item
                // genre is translated in the current language.
                stalkerCategoryName: this.stalkerCategoryName(),
            }),
            statusLabel: isDegradedStalkerLive
                ? this.translateText(SEARCH_LOADED_ONLY_STATUS)
                : '',
            minLength:
                route.searchMode === 'remote-search' ? remoteMinLength : 1,
            advancedRouteTarget: null,
        };
    });
    readonly canUseSearch = computed(() => this.searchCapability().enabled);
    readonly searchPlaceholder = computed(
        () => this.searchCapability().placeholderKey
    );
    readonly searchScopeLabel = computed(
        () => this.searchCapability().scopeLabel
    );
    readonly searchStatusLabel = computed(
        () => this.searchCapability().statusLabel
    );
    readonly canClearCategoryScope = computed(() => {
        const route = this.routeState.currentRoute();
        const context = route.context;
        if (route.kind !== 'portal' || !context) {
            return false;
        }

        if (context.provider === 'xtreams') {
            return (
                (route.section === 'vod' ||
                    route.section === 'series' ||
                    route.section === 'live') &&
                (this.xtreamStore()?.selectedCategoryId() ?? null) !== null
            );
        }

        if (context.provider === 'stalker') {
            const stalkerCat = this.stalkerStore()?.selectedCategoryId();
            return (
                (route.section === 'vod' ||
                    route.section === 'series' ||
                    route.section === 'itv' ||
                    route.section === 'radio') &&
                !!stalkerCat &&
                stalkerCat !== '*'
            );
        }

        return false;
    });

    clearCategoryScope(): void {
        const route = this.routeState.currentRoute();
        const context = route.context;
        const section = route.section;
        if (!context || !this.canClearCategoryScope()) {
            return;
        }

        // A scope to clear means its store is loaded (see the computed).
        const xtreamStore = this.xtreamStore();
        const stalkerStore = this.stalkerStore();

        if (context.provider === 'xtreams' && xtreamStore) {
            clearCategoryScope({
                router: this.router,
                provider: 'xtreams',
                store: xtreamStore,
                playlistId: context.playlistId,
                section,
                searchQuery: this.searchQuery(),
            });
            return;
        }

        if (context.provider === 'stalker' && stalkerStore) {
            clearCategoryScope({
                router: this.router,
                provider: 'stalker',
                store: stalkerStore,
                playlistId: context.playlistId,
                section,
                searchQuery: this.searchQuery(),
            });
        }
    }

    onSearchInput(value: string): void {
        this.searchSync.onSearchInput(value);
    }

    onSearchEnter(value: string): void {
        const trimmedValue = value.trim();
        this.searchQuery.set(trimmedValue);

        // Enter on settings jumps to the best match, like picking the first
        // result. The reveal navigation drops `q`, which clears the box. The
        // term is deliberately not applied: applying would make the `q` sync
        // start its own navigation, superseding the reveal navigation (the
        // reveal also cancels a keystroke still waiting for its debounce).
        if (this.routeState.currentRoute().kind === 'settings') {
            const [bestMatch] = this.settingsSearch.search(trimmedValue, 1);
            if (bestMatch) {
                this.settingsSearch.reveal(bestMatch.entry);
            } else {
                this.searchSync.applySearchQuery(trimmedValue);
            }
            return;
        }

        if (this.searchCapability().behavior === 'global-launcher') {
            const target = this.searchCapability().advancedRouteTarget;
            if (target && trimmedValue) {
                void this.router.navigate(target, {
                    queryParams: { q: trimmedValue },
                });
            }
            return;
        }

        if (this.searchCapability().behavior === 'advanced-only') {
            const advancedRouteTarget =
                this.searchCapability().advancedRouteTarget;
            if (!advancedRouteTarget) {
                this.searchSync.applySearchQuery(trimmedValue);
                return;
            }

            this.setXtreamSearchTerm(trimmedValue);
            this.searchSync.applySearchQuery(trimmedValue);
            void this.router.navigate(advancedRouteTarget, {
                queryParams: trimmedValue ? { q: trimmedValue } : {},
            });
            return;
        }

        this.searchSync.applySearchQuery(trimmedValue);
    }

    openPlaylistSearchFromPalette(query: string): void {
        const effectiveContext =
            this.routeState.dashboardXtreamContext() ??
            this.routeState.currentContext();

        if (!effectiveContext) {
            return;
        }

        this.searchSync.setSearchState(query);

        if (effectiveContext.provider === 'xtreams') {
            this.setXtreamSearchTerm(query);
            void this.router.navigate(
                [
                    '/workspace',
                    'xtreams',
                    effectiveContext.playlistId,
                    'search',
                ],
                {
                    queryParams: query ? { q: query } : {},
                }
            );
            return;
        }

        if (effectiveContext.provider === 'stalker') {
            void this.router.navigate(
                [
                    '/workspace',
                    'stalker',
                    effectiveContext.playlistId,
                    'search',
                ],
                {
                    queryParams: query ? { q: query } : {},
                }
            );
        }
    }

    /**
     * Opening Xtream search from the dashboard or the palette may come before
     * any Xtream route has loaded the store, so load it for the term.
     */
    private setXtreamSearchTerm(term: string): void {
        this.portalStores
            .loadXtream()
            .then((store) => store.setSearchTerm(term))
            .catch(() => undefined);
    }

    private stalkerCategoryName(): string {
        const store = this.stalkerStore();
        return store
            ? stalkerCategoryLabelText(
                  store.getSelectedCategoryLabel(),
                  (key) => this.translateText(key)
              )
            : '';
    }

    private translateText(
        key: string,
        params?: Record<string, string | number>
    ): string {
        return this.translate.instant(key, params);
    }
}

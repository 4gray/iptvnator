import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    linkedSignal,
    type Signal,
    signal,
    untracked,
} from '@angular/core';
import {
    firstNonBlankStalkerIdText,
    isStalkerItemWithheld,
    resolveSearchWithheldCategoryIds,
    searchStalkerCatalogPage,
    StalkerPortalRepairService,
    type StalkerSearchContentType,
    type StalkerSearchPage,
    StalkerSessionService,
    type StalkerVodSource,
    withoutWithheldStalkerItems,
} from '@iptvnator/portal/stalker/data-access';
import {
    DataService,
    ParentalLockService,
    PlaylistsService,
    SettingsStore,
} from '@iptvnator/services';
import { resetHostConnectivityGuard } from '@iptvnator/services/host-connectivity-reset';
import {
    GLOBAL_SEARCH_MIN_LENGTH,
    isFullStalkerPortalPlaylist,
    isStalkerAccountPlaylist,
    isStalkerSeriesItem,
    type PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import { stalkerSessionFingerprint } from '@iptvnator/shared/interfaces/stalker-session';
import { firstValueFrom } from 'rxjs';

import type {
    StalkerGlobalSearchContext,
    StalkerGlobalSearchGroup,
    StalkerGlobalSearchItem,
} from './stalker-global-search.types';

type SearchCriteria = Omit<
    StalkerGlobalSearchContext,
    'sources' | 'excludeHidden'
>;

interface SearchPortal {
    playlist: PlaylistMeta;
    origins: readonly StalkerSearchContentType[];
    more: readonly StalkerSearchContentType[];
    loading: readonly StalkerSearchContentType[];
    failed: readonly StalkerSearchContentType[];
    items: readonly StalkerGlobalSearchItem[];
}

interface SearchSubmission {
    generation: number;
    criteria: SearchCriteria;
    portals: ReadonlyMap<string, SearchPortal>;
}

interface SearchJob {
    generation: number;
    playlistId: string;
    origin: StalkerSearchContentType;
}

function sameCriteria(a: SearchCriteria, b: SearchCriteria): boolean {
    return (
        a.term === b.term &&
        a.movies === b.movies &&
        a.series === b.series &&
        a.lockVersion === b.lockVersion
    );
}

const MAX_ACTIVE_PAGES = 2;

@Injectable()
export class StalkerGlobalSearchService {
    private readonly destroyRef = inject(DestroyRef);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly playlists = inject(PlaylistsService);
    private readonly requestDeps = {
        dataService: inject(DataService),
        stalkerSession: inject(StalkerSessionService),
        portalRepair: inject(StalkerPortalRepairService),
        localCatalog: inject(SettingsStore).stalkerCatalogLab,
    };
    private readonly readContext =
        signal<Signal<StalkerGlobalSearchContext> | null>(null);
    private readonly submission = linkedSignal({
        source: () => this.readContext()?.(),
        computation: (context, previous): SearchSubmission | undefined => {
            const submission = previous?.value;
            if (
                !submission ||
                !context ||
                !sameCriteria(submission.criteria, context)
            ) {
                return undefined;
            }
            return {
                ...submission,
                portals: new Map(
                    [...submission.portals].filter(([, { playlist }]) =>
                        this.isCurrentSource(playlist, context)
                    )
                ),
            };
        },
    });
    private generation = 0;
    private pending: SearchJob[] = [];
    private active = 0;

    readonly groups = computed<readonly StalkerGlobalSearchGroup[]>(() =>
        Array.from(this.submission()?.portals.values() ?? [], (portal) => {
            const { playlist, origins, more, loading, failed, items } = portal;
            const vod = this.withheld(portal, 'vod');
            const series = this.withheld(portal, 'series');
            return {
                playlistId: playlist._id,
                playlistName: playlist.title,
                origins,
                more,
                loading: loading.length > 0,
                hasError: failed.length > 0,
                items: items.filter(
                    ({ item, origin }) =>
                        !isStalkerItemWithheld(
                            item,
                            origin,
                            origin === 'vod' ? vod : series
                        )
                ),
            };
        })
    );

    constructor() {
        // Retire the submission even when the route hides the preview.
        effect(() => {
            this.readContext()?.();
            untracked(this.submission);
        });
        this.destroyRef.onDestroy(() => {
            this.pending = [];
            this.submission.set(undefined);
            this.readContext.set(null);
        });
    }

    search(readContext: Signal<StalkerGlobalSearchContext>): void {
        if (this.destroyRef.destroyed) {
            return;
        }
        this.readContext.set(readContext);
        const { sources, ...criteria } = readContext();
        const playlists = sources.filter(isStalkerAccountPlaylist);
        if (
            criteria.term.trim().length < GLOBAL_SEARCH_MIN_LENGTH ||
            !(criteria.movies || criteria.series) ||
            !playlists.length
        ) {
            return;
        }
        const current = this.submission();
        if (current?.portals.size === playlists.length) {
            return;
        }

        const generation = ++this.generation;
        const origins: StalkerSearchContentType[] = criteria.series
            ? ['vod', 'series']
            : ['vod'];
        this.submission.set({
            generation,
            criteria,
            portals: new Map(
                playlists.map((playlist) => [
                    playlist._id,
                    {
                        playlist,
                        origins,
                        more: [],
                        loading: origins,
                        failed: [],
                        items: [],
                    },
                ])
            ),
        });
        this.pending = [];
        for (const origin of origins) {
            for (const { _id: playlistId } of playlists) {
                this.pending.push({ generation, playlistId, origin });
            }
        }
        this.drain();
    }

    async retry(
        playlistId: string,
        readContext: Signal<StalkerGlobalSearchContext>
    ): Promise<void> {
        if (this.destroyRef.destroyed) {
            return;
        }
        this.readContext.set(readContext);
        const submission = this.submission();
        const portal = submission?.portals.get(playlistId);
        if (
            !submission ||
            !portal?.failed.length ||
            !this.isCurrentSource(portal.playlist)
        ) {
            return;
        }
        const jobs = portal.failed.map((origin) => ({
            generation: submission.generation,
            playlistId,
            origin,
        }));
        this.replacePortal(submission, {
            ...portal,
            loading: [...portal.loading, ...portal.failed],
            failed: [],
        });
        const { dataService, portalRepair } = this.requestDeps;
        const { portalUrl } = portalRepair.applyOverride(portal.playlist);
        await resetHostConnectivityGuard(dataService, portalUrl);
        if (this.currentPortal(jobs[0])) {
            this.pending.push(...jobs);
            this.drain();
        }
    }

    canOpen(item: StalkerGlobalSearchItem): boolean {
        const portal = this.submission()?.portals.get(item.playlistId);
        return (
            !!portal?.items.includes(item) &&
            this.isCurrentSource(portal.playlist) &&
            !isStalkerItemWithheld(
                item.item,
                item.origin,
                this.withheld(portal, item.origin)
            )
        );
    }

    private isCurrentSource(
        submitted: PlaylistMeta,
        context = this.readContext()?.()
    ): boolean {
        const { _id } = submitted;
        const current = context?.sources.find((source) => source._id === _id);
        if (!current || !isStalkerAccountPlaylist(current)) {
            return false;
        }
        const from = this.requestDeps.portalRepair.applyOverride(submitted);
        const to = this.requestDeps.portalRepair.applyOverride(current);
        return (
            from.portalUrl === to.portalUrl &&
            isFullStalkerPortalPlaylist(from) ===
                isFullStalkerPortalPlaylist(to) &&
            stalkerSessionFingerprint(from) === stalkerSessionFingerprint(to)
        );
    }

    private currentPortal(job: SearchJob) {
        const submission = this.submission();
        if (submission?.generation !== job.generation) {
            return undefined;
        }
        const portal = submission.portals.get(job.playlistId);
        return portal && this.isCurrentSource(portal.playlist)
            ? { submission, portal }
            : undefined;
    }

    private drain(): void {
        while (this.active < MAX_ACTIVE_PAGES) {
            const job = this.pending.shift();
            if (!job) {
                return;
            }
            void this.run(job);
        }
    }

    private async run(job: SearchJob): Promise<void> {
        if (!this.currentPortal(job)) {
            return;
        }
        this.active++;
        try {
            // The inventory projection omits the saved portal mode and device identity.
            const playlist = await firstValueFrom(
                this.playlists.getPlaylistById(job.playlistId)
            );
            const current = this.currentPortal(job);
            if (!current) {
                return;
            }
            if (
                playlist?._id !== job.playlistId ||
                !isStalkerAccountPlaylist(playlist)
            ) {
                throw new Error('Stalker source is unavailable');
            }
            const page = await searchStalkerCatalogPage(
                this.requestDeps,
                playlist,
                job.origin,
                current.submission.criteria.term,
                1,
                { silent: true }
            );
            this.settle(job, page);
        } catch {
            this.settle(job);
        } finally {
            this.active--;
            this.drain();
        }
    }

    private settle(job: SearchJob, page?: StalkerSearchPage): void {
        const current = this.currentPortal(job);
        if (!current) {
            return;
        }
        const { submission, portal } = current;
        const rows = page?.rawItems;
        const total = page?.totalItems;
        const hasMore =
            rows &&
            (total === undefined ? rows.length > 0 : total > rows.length);
        this.replacePortal(submission, {
            ...portal,
            loading: portal.loading.filter((origin) => origin !== job.origin),
            failed: rows ? portal.failed : [...portal.failed, job.origin],
            more: hasMore ? [...portal.more, job.origin] : portal.more,
            items: rows
                ? this.appendItems(portal.items, job, submission.criteria, rows)
                : portal.items,
        });
    }

    private replacePortal(
        submission: SearchSubmission,
        portal: SearchPortal
    ): void {
        const portals = new Map(submission.portals);
        portals.set(portal.playlist._id, portal);
        this.submission.set({ ...submission, portals });
    }

    private withheld(
        portal: SearchPortal,
        origin: StalkerSearchContentType
    ): ReadonlySet<string> {
        const context = this.readContext()?.();
        const source = context?.sources.find(
            ({ _id }) => _id === portal.playlist._id
        );
        const hidden = source?.hiddenStalkerCategories;
        return resolveSearchWithheldCategoryIds(
            this.parentalLock,
            portal.playlist._id,
            origin,
            context?.excludeHidden ? hidden?.[origin] : undefined
        );
    }

    private appendItems(
        existing: readonly StalkerGlobalSearchItem[],
        job: SearchJob,
        criteria: SearchCriteria,
        rawItems: StalkerVodSource[]
    ): StalkerGlobalSearchItem[] {
        const { playlistId, origin } = job;
        const withheld = resolveSearchWithheldCategoryIds(
            this.parentalLock,
            playlistId,
            origin
        );
        const items = [...existing];
        const keys = new Set(items.map(({ key }) => key));
        for (const item of withoutWithheldStalkerItems(
            rawItems,
            origin,
            withheld
        )) {
            const series = origin === 'series' || isStalkerSeriesItem(item);
            if (series ? !criteria.series : !criteria.movies) {
                continue;
            }
            const displayType = series ? 'series' : 'movie';
            const id = firstNonBlankStalkerIdText(
                item.id,
                item.stream_id,
                item.movie_id,
                item.series_id
            );
            const key = JSON.stringify([playlistId, origin, id]);
            if (id && !keys.has(key)) {
                keys.add(key);
                items.push({ playlistId, origin, id, displayType, item, key });
            }
        }
        return items;
    }
}

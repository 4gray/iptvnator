import {
    Injectable,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { SourceChoiceService } from '@iptvnator/portal/shared/data-access';
import { queryParamSignal } from '@iptvnator/portal/shared/util';
import { ParentalLockService, SettingsStore } from '@iptvnator/services';
import {
    LibraryCatalogService,
    readLibraryPreferences,
    writeLibraryPreferences,
    type LibraryPreferences,
    type LibraryYearSpan,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    STALKER_CATALOG_TYPES,
    type LibraryCard,
    type LibraryFacets,
    type LibraryFilter,
    type LibraryKind,
    type LibrarySort,
    type StalkerCatalogType,
} from '@iptvnator/shared/interfaces';

export interface LibrarySourceRow {
    readonly id: string;
    readonly name: string;
    readonly on: boolean;
    /** The account has expired or is disabled: off unless switched on. */
    readonly plays: boolean;
}

const sameList = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * What the Library page shows and how it got there: the remembered choices,
 * the filter built from them, and the cards read for it page by page.
 */
@Injectable()
export class LibraryPageState {
    private readonly catalog = inject(LibraryCatalogService);
    private readonly choice = inject(SourceChoiceService);
    private readonly parentalLock = inject(ParentalLockService);
    private readonly playlists = inject(Store).selectSignal(
        selectAllPlaylistsMeta
    );

    readonly preferences = signal<LibraryPreferences>(readLibraryPreferences());
    /** The visit Back returns to; its cards are used by the first list. */
    private visit = this.catalog.takeVisit();
    /** Where that list was scrolled to, once its cards are back. */
    readonly returnTo = signal<number | null>(null);
    readonly genre = signal<string | null>(this.visit?.genre ?? null);
    readonly years = signal<LibraryYearSpan | null>(this.visit?.years ?? null);

    /** The header's search box writes `q`. */
    readonly search = queryParamSignal(inject(ActivatedRoute), 'q', (value) =>
        (value ?? '').trim()
    );
    /** While searching: how many titles the other kind has. */
    private readonly otherKindTotal = signal<number | null>(null);

    readonly cards = signal<readonly LibraryCard[]>([]);
    readonly total = signal<number | null>(null);
    readonly facets = signal<LibraryFacets | null>(null);
    readonly loading = signal(true);
    readonly appending = signal(false);
    readonly appendError = signal(false);
    /** Changes with every new list, so the grid starts from the top. */
    readonly listVersion = signal(0);
    private cursor: string | null = null;
    readonly hasMore = signal(false);

    /** Portal addresses of the Stalker sources, for relative artwork. */
    readonly portalUrls = computed(
        () =>
            new Map(
                (this.playlists() ?? [])
                    .filter((playlist) => !!playlist.macAddress)
                    .map((playlist) => [playlist._id, playlist.portalUrl ?? ''])
            )
    );

    /**
     * Every Xtream source and every Stalker one, whether or not the Library
     * can read it, so a source switched off stays out from the first list.
     */
    private readonly candidates = computed(() => {
        const rank = this.choice.rankOf({ allowUnreachable: true });
        const chosen = this.preferences().sources;
        return (this.playlists() ?? [])
            .filter((playlist) => playlist.serverUrl || playlist.macAddress)
            .map((playlist) => {
                const plays = rank({ playlistId: playlist._id }) !== null;
                return {
                    id: playlist._id,
                    name: playlist.title,
                    plays,
                    stalker: !!playlist.macAddress,
                    on: chosen[playlist._id] ?? plays,
                };
            });
    });

    /** Stalker catalogs are read from their local copies: a lab of its own. */
    private readonly readsStalker = inject(SettingsStore).stalkerCatalogLab;

    /** The sources in the Library, with whether they take part. */
    readonly sources = computed<LibrarySourceRow[]>(() => {
        const copied = this.catalog.status()?.stalkerPlaylistIds ?? [];
        return this.candidates().filter(
            (source) =>
                !source.stalker ||
                (this.readsStalker() && copied.includes(source.id))
        );
    });

    private readonly excluded = computed(
        () =>
            this.candidates()
                .filter(
                    (source) =>
                        !source.on || (source.stalker && !this.readsStalker())
                )
                .map((source) => source.id),
        { equal: sameList }
    );

    /** The database applies Xtream locks itself; Stalker locks it is told. */
    private readonly lockedStalker = computed(() => {
        this.parentalLock.version();
        if (!this.parentalLock.active()) return [];
        const locked: {
            playlistId: string;
            type: StalkerCatalogType;
            categoryId: string;
        }[] = [];
        for (const playlistId of this.portalUrls().keys()) {
            for (const type of STALKER_CATALOG_TYPES) {
                this.parentalLock
                    .lockedStalkerIds(playlistId, type)
                    .forEach((categoryId) =>
                        locked.push({ playlistId, type, categoryId })
                    );
            }
        }
        return locked;
    });

    /** Kind and sources only: what the filter counts are taken over. */
    private readonly scope = computed<LibraryFilter>(() => ({
        kind: this.preferences().kind,
        excludedPlaylistIds: [
            ...this.excluded(),
            ...(this.parentalLock.withholdsEverything()
                ? this.portalUrls().keys()
                : []),
        ],
        lockedStalkerCategories: this.lockedStalker(),
    }));

    readonly filter = computed<LibraryFilter>(() => ({
        ...this.scope(),
        text: this.search(),
        languages: this.preferences().languages,
        quality: this.preferences().quality,
        genre: this.genre(),
        yearFrom: this.years()?.from ?? null,
        yearTo: this.years()?.to ?? null,
    }));

    readonly filtered = computed(
        () =>
            this.preferences().languages.length > 0 ||
            !!this.preferences().quality ||
            !!this.genre() ||
            !!this.years()
    );

    constructor() {
        effect(() => {
            const sort = this.preferences().sort;
            const filter = this.filter();
            this.catalog.generation();
            // Locking or unlocking changes which titles may be shown.
            this.parentalLock.version();
            untracked(() => {
                if (!this.returnToVisit()) void this.reload(filter, sort);
            });
        });
        effect(() => {
            const scope = this.scope();
            this.catalog.generation();
            this.parentalLock.version();
            untracked(() => void this.loadFacets(scope));
        });
    }

    /** Matches of a search per kind, so none stay hidden behind the toggle. */
    matches(kind: LibraryKind): number | null {
        if (!this.search()) return null;
        return kind === this.preferences().kind
            ? this.total()
            : this.otherKindTotal();
    }

    update(change: Partial<LibraryPreferences>): void {
        const next = { ...this.preferences(), ...change };
        this.preferences.set(next);
        writeLibraryPreferences(next);
    }

    toggleLanguage(code: string): void {
        const languages = this.preferences().languages;
        this.update({
            languages: languages.includes(code)
                ? languages.filter((language) => language !== code)
                : [...languages, code],
        });
    }

    toggleSource(source: LibrarySourceRow): void {
        this.update({
            sources: { ...this.preferences().sources, [source.id]: !source.on },
        });
    }

    setAllSources(on: boolean): void {
        const sources = { ...this.preferences().sources };
        for (const source of this.sources()) sources[source.id] = on;
        this.update({ sources });
    }

    /** Called when a title is opened: Back shows this list again. */
    keepVisit(scrollTop: number): void {
        if (this.loading()) return;
        this.catalog.keepVisit({
            genre: this.genre(),
            years: this.years(),
            list: this.listKey(),
            cards: this.cards(),
            cursor: this.cursor,
            total: this.total(),
            otherKindTotal: this.otherKindTotal(),
            scrollTop,
        });
    }

    /** False when there is none, or the list it showed is another one now. */
    private returnToVisit(): boolean {
        const visit = this.visit;
        this.visit = null;
        if (!visit || visit.total === null || visit.list !== this.listKey()) {
            return false;
        }
        this.cards.set(visit.cards);
        this.setCursor(visit.cursor);
        this.total.set(visit.total);
        this.otherKindTotal.set(visit.otherKindTotal);
        this.listVersion.update((version) => version + 1);
        this.loading.set(false);
        this.returnTo.set(visit.scrollTop);
        return true;
    }

    private listKey(): string {
        return JSON.stringify([
            this.filter(),
            this.preferences().sort,
            this.catalog.generation(),
            this.parentalLock.version(),
        ]);
    }

    clearFilters(): void {
        this.genre.set(null);
        this.years.set(null);
        this.update({ languages: [], quality: null });
    }

    async loadMore(): Promise<void> {
        if (this.appending() || this.loading() || !this.cursor) return;
        const version = this.listVersion();
        this.appending.set(true);
        this.appendError.set(false);
        try {
            const page = await this.catalog.page(
                this.filter(),
                this.preferences().sort,
                this.cursor
            );
            if (version !== this.listVersion()) return;
            this.cards.update((cards) => [...cards, ...page.items]);
            this.setCursor(page.cursor);
        } catch {
            if (version === this.listVersion()) this.appendError.set(true);
        } finally {
            if (version === this.listVersion()) this.appending.set(false);
        }
    }

    private async reload(
        filter: LibraryFilter,
        sort: LibrarySort
    ): Promise<void> {
        const version = this.listVersion() + 1;
        this.listVersion.set(version);
        this.appending.set(false);
        this.appendError.set(false);
        this.loading.set(true);
        this.total.set(null);
        this.otherKindTotal.set(null);
        try {
            const page = await this.catalog.page(filter, sort, null);
            if (version !== this.listVersion()) return;
            this.cards.set(page.items);
            this.setCursor(page.cursor);
            this.loading.set(false);
            const total = await this.catalog.count(filter);
            if (version !== this.listVersion()) return;
            this.total.set(total);
            if (!filter.text) return;
            // Switching the kind drops the genre, so it is not counted in.
            const other = await this.catalog.count({
                ...filter,
                kind: filter.kind === 'movie' ? 'series' : 'movie',
                genre: null,
            });
            if (version === this.listVersion()) this.otherKindTotal.set(other);
        } catch {
            if (version !== this.listVersion()) return;
            this.cards.set([]);
            this.setCursor(null);
            this.loading.set(false);
        }
    }

    private async loadFacets(scope: LibraryFilter): Promise<void> {
        try {
            const facets = await this.catalog.facets(scope);
            if (scope === this.scope()) this.facets.set(facets);
        } catch {
            // The page works without counts; the next change asks again.
        }
    }

    private setCursor(cursor: string | null): void {
        this.cursor = cursor;
        this.hasMore.set(cursor !== null);
    }
}

import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs';
import { keepChosenSourcesChecked } from '@iptvnator/portal/shared/data-access';
import { StateViewComponent } from '@iptvnator/ui/state';
import {
    DashboardDataService,
    ForYouCard,
    ForYouListsService,
    ForYouPreferencesService,
    ForYouService,
    forYouPickKey,
    getTitleMatchNavigation,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    DashboardRailActionSelection,
    DashboardRailCard,
    DashboardRailComponent,
} from '../rails/dashboard-rail.component';
import { DashboardRailSkeletonComponent } from '../rails/dashboard-rail-skeleton.component';
import { ForYouListsComponent } from './for-you-lists.component';

const NOT_INTERESTED = 'for-you-not-interested';
const LAYOUT_KEY = 'iptvnator.for-you-layout';
/** Cards of the leading "Best matches" rail of the mix. */
const BEST_CARDS = 18;
const MAX_GENRE_RAILS = 6;
const MIN_GENRE_CARDS = 4;
const MAX_GENRE_CHIPS = 10;

/** One ranked list, or the cards under the title that recommends them. */
type ForYouLayout = 'mix' | 'titles';

function storedLayout(): ForYouLayout {
    try {
        return localStorage.getItem(LAYOUT_KEY) === 'titles' ? 'titles' : 'mix';
    } catch {
        return 'mix';
    }
}
const CARD_ID_PREFIX = 'for-you-';

type ForYouState = 'tmdb-off' | 'loading' | 'no-seeds' | 'no-cards' | 'ready';

interface ForYouRail {
    readonly id: string;
    readonly label: string;
    readonly cards: DashboardRailCard[];
}

interface ForYouSeedRow {
    readonly key: string;
    readonly title: string;
    readonly posterUrl: string | null;
    readonly icon: string;
    readonly noteKey: string;
    readonly count: number;
    readonly on: boolean;
    /** A title of the viewer's own list: it can also be removed. */
    readonly picked: boolean;
}

const RAIL_LABELS = {
    watched: 'WORKSPACE.DASHBOARD.TMDB_RECOMMENDED_BECAUSE',
    favorite: 'FOR_YOU.BECAUSE_FAVORITE',
    picked: 'FOR_YOU.BECAUSE_PICKED',
} as const;

const SEED_NOTES = {
    watched: 'FOR_YOU.SEED_WATCHED',
    favorite: 'FOR_YOU.SEED_FAVORITE',
    picked: 'FOR_YOU.SEED_PICKED',
} as const;

/**
 * `/workspace/for-you` (Settings → Labs → For you): what the viewer may
 * want to watch next, grouped by the watched title that recommends it, next
 * to the list of those titles. Switching a title off takes its cards away;
 * "Not interested" hides one card. Both are remembered per profile. The
 * viewer can also build the page from a list of their own instead: a few
 * titles found on TMDB (`ForYouListsComponent`).
 */
@Component({
    selector: 'lib-for-you',
    imports: [
        DashboardRailComponent,
        DashboardRailSkeletonComponent,
        ForYouListsComponent,
        MatButtonModule,
        MatIcon,
        MatSlideToggleModule,
        NgTemplateOutlet,
        StateViewComponent,
        TranslatePipe,
    ],
    templateUrl: './for-you.component.html',
    styleUrl: './for-you.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ForYouComponent {
    private readonly service = inject(ForYouService);
    private readonly data = inject(DashboardDataService);
    private readonly router = inject(Router);
    private readonly translate = inject(TranslateService);
    readonly preferences = inject(ForYouPreferencesService);
    private readonly lists = inject(ForYouListsService);

    readonly activeList = this.lists.activeList;

    private readonly languageTick = toSignal(
        this.translate.onLangChange.pipe(map(() => Date.now())),
        { initialValue: 0 }
    );

    readonly view = this.service.view;
    readonly loading = this.service.loading;

    readonly state = computed<ForYouState>(() => {
        if (!this.service.isAvailable) {
            return 'tmdb-off';
        }
        if (this.view().total > 0 || this.genre()) {
            return 'ready';
        }
        if (this.loading() || !this.data.globalFavoritesLoaded()) {
            return 'loading';
        }
        return this.service.seeds().length === 0 ? 'no-seeds' : 'no-cards';
    });

    readonly layout = signal<ForYouLayout>(storedLayout());
    readonly genre = this.service.genre;
    readonly genres = computed(() =>
        this.view().genres.slice(0, MAX_GENRE_CHIPS)
    );

    readonly rails = computed<ForYouRail[]>(() =>
        this.layout() === 'mix' ? this.mixRails() : this.titleRails()
    );

    /**
     * The mix: the strongest suggestions of all titles together, then the
     * rest by genre, then what no genre rail took.
     */
    private readonly mixRails = computed<ForYouRail[]>(() => {
        this.languageTick();
        const { mix, genres } = this.view();
        const rails: ForYouRail[] = [];
        const shown = new Set<string>();
        const add = (id: string, label: string, cards: ForYouCard[]) => {
            cards.forEach((card) => shown.add(card.key));
            rails.push({
                id,
                label,
                cards: cards.map((card) => this.toRailCard(card, true)),
            });
        };
        add('best', this.translate.instant('FOR_YOU.BEST'), [
            ...mix.slice(0, BEST_CARDS),
        ]);
        const best = new Set(shown);
        for (const genre of genres) {
            if (rails.length > MAX_GENRE_RAILS || genre === this.genre()) {
                continue;
            }
            const cards = mix.filter(
                (card) => !best.has(card.key) && card.genres.includes(genre)
            );
            if (cards.length >= MIN_GENRE_CARDS) {
                add(
                    `genre-${genre}`,
                    this.translate.instant(`PORTALS.GENRES.${genre}`),
                    cards
                );
            }
        }
        const rest = mix.filter((card) => !shown.has(card.key));
        if (rest.length > 0) {
            add('more', this.translate.instant('FOR_YOU.MORE'), rest);
        }
        return rails.filter((rail) => rail.cards.length > 0);
    });

    private readonly titleRails = computed<ForYouRail[]>(() => {
        this.languageTick();
        const { top, groups } = this.view();
        const rails: ForYouRail[] = groups.map(({ seed, cards }) => ({
            id: `seed-${seed.key}`,
            label: this.translate.instant(RAIL_LABELS[seed.origin], {
                title: seed.title,
            }),
            cards: cards.map((card) => this.toRailCard(card, false)),
        }));
        if (top.length > 0) {
            rails.unshift({
                id: 'top',
                label: this.translate.instant('FOR_YOU.TOP'),
                cards: top.map((card) => this.toRailCard(card, true)),
            });
        }
        return rails;
    });

    /** The titles that count, then the ones switched off. */
    readonly seedRows = computed<ForYouSeedRow[]>(() => {
        const counts = new Map<string, number>();
        const { top, groups } = this.view();
        for (const { seed, cards } of groups) {
            counts.set(seed.key, cards.length);
        }
        for (const card of top) {
            for (const title of new Set(card.seedTitles)) {
                const seed = this.service
                    .seeds()
                    .find((entry) => entry.title === title);
                if (seed) {
                    counts.set(seed.key, (counts.get(seed.key) ?? 0) + 1);
                }
            }
        }
        const active = this.service.seeds().map((seed) => ({
            key: seed.key,
            title: seed.title,
            posterUrl: seed.posterUrl,
            icon: seed.type === 'movie' ? 'movie' : 'video_library',
            noteKey: SEED_NOTES[seed.origin],
            count: counts.get(seed.key) ?? 0,
            on: true,
            picked: seed.origin === 'picked',
        }));
        const list = this.activeList();
        if (list) {
            const off = list.titles
                .filter((pick) => pick.off)
                .map((pick) => ({
                    key: forYouPickKey(pick),
                    title: pick.title,
                    posterUrl: pick.posterUrl,
                    icon:
                        pick.mediaType === 'movie' ? 'movie' : 'video_library',
                    noteKey: 'FOR_YOU.SEED_MUTED',
                    count: 0,
                    on: false,
                    picked: true,
                }));
            return [...active, ...off];
        }
        const muted = this.preferences.muted().map((entry) => ({
            key: entry.key,
            title: entry.title,
            posterUrl: null,
            icon: 'visibility_off',
            noteKey: 'FOR_YOU.SEED_MUTED',
            count: 0,
            on: false,
            picked: false,
        }));
        return [...active, ...muted];
    });

    readonly hasCountedSeeds = computed(() => this.service.seeds().length > 0);
    readonly hasOffSeeds = computed(() =>
        this.seedRows().some((row) => !row.on)
    );

    /** Posters that did not load: their rows show the type icon instead. */
    readonly failedPosters = signal<Readonly<Record<string, true>>>({});

    constructor() {
        // A genre none of the cards has any more would hide all of them.
        effect(() => {
            const genre = this.genre();
            if (genre && !this.view().genres.includes(genre)) {
                untracked(() => this.genre.set(null));
            }
        });
        // A card moves off a source that stopped answering, as on the
        // dashboard rails.
        keepChosenSourcesChecked({
            chosen: () => this.view().mix.map((card) => card.match),
            candidates: () => this.service.candidateMatches(),
        });
        void this.data.reloadGlobalRecentItems();
        void this.data.reloadGlobalFavorites();
        void this.data.reloadPlaybackPositions().catch(() => undefined);

        // The same inputs the dashboard rail waits for, plus the mutes: the
        // service keys its loads and skips the ones that change nothing.
        effect(() => {
            if (!this.data.globalFavoritesLoaded()) {
                return;
            }
            this.data.globalRecentVodItems();
            this.data.globalFavoriteItems();
            this.data.playbackPositions$();
            this.data.playlists();
            this.preferences.mutedKeys();
            this.activeList();
            this.languageTick();
            untracked(() => void this.service.load());
        });
    }

    setSeed(row: ForYouSeedRow, on: boolean): void {
        const list = this.activeList();
        if (list) {
            this.lists.setTitlesOff(list.id, !on, row.key);
            return;
        }
        this.preferences.setMuted({ key: row.key, title: row.title }, !on);
    }

    removeSeed(row: ForYouSeedRow): void {
        const list = this.activeList();
        if (list) {
            this.lists.removeTitle(list.id, row.key);
        }
    }

    /** Switches every counted title off, or all of them back on. */
    setAllSeeds(on: boolean): void {
        const list = this.activeList();
        if (list) {
            this.lists.setTitlesOff(list.id, !on);
            return;
        }
        if (on) {
            this.preferences.unmuteAll();
            return;
        }
        this.preferences.muteAll(
            this.service
                .seeds()
                .map((seed) => ({ key: seed.key, title: seed.title }))
        );
    }

    setLayout(layout: ForYouLayout): void {
        this.layout.set(layout);
        try {
            localStorage.setItem(LAYOUT_KEY, layout);
        } catch {
            // The choice then lasts until the page is left.
        }
    }

    refresh(): void {
        void this.service.refresh();
    }

    onAction({ action, card }: DashboardRailActionSelection): void {
        if (action.id === NOT_INTERESTED) {
            this.preferences.dismiss({
                key: card.id.slice(CARD_ID_PREFIX.length),
                title: card.title,
            });
        }
    }

    openTmdbSettings(): void {
        void this.router.navigate(['/workspace/settings/tmdb']);
    }

    private toRailCard(
        card: ForYouCard,
        withReason: boolean
    ): DashboardRailCard {
        const facts = [
            card.year !== null ? String(card.year) : null,
            card.rating ? `★ ${card.rating}` : null,
            card.match.playlistName,
        ]
            .filter((value): value is string => Boolean(value))
            .join(' · ');
        return {
            id: `${CARD_ID_PREFIX}${card.key}`,
            title: card.title,
            // Under the shared rail the titles behind a card are its reason.
            subtitle: withReason ? card.seedTitles.join(', ') : facts,
            imageUrl: card.posterUrl ?? undefined,
            icon: card.mediaType === 'movie' ? 'movie' : 'video_library',
            contentType: card.mediaType === 'movie' ? 'movie' : 'series',
            actions: [
                {
                    id: NOT_INTERESTED,
                    labelKey: 'FOR_YOU.NOT_INTERESTED',
                    icon: 'visibility_off',
                },
            ],
            ...getTitleMatchNavigation(card.match),
        };
    }

    protected trackSeed(row: ForYouSeedRow): string {
        return `${row.on}:${row.key}`;
    }

    markPosterFailed(url: string): void {
        this.failedPosters.update((failed) => ({ ...failed, [url]: true }));
    }
}

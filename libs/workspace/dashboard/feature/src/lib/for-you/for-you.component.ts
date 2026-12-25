import { NgTemplateOutlet } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    inject,
    untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { map } from 'rxjs';
import { StateViewComponent } from '@iptvnator/ui/state';
import {
    DashboardDataService,
    ForYouCard,
    ForYouPreferencesService,
    ForYouService,
    getTitleMatchNavigation,
} from '@iptvnator/workspace/dashboard/data-access';
import {
    DashboardRailActionSelection,
    DashboardRailCard,
    DashboardRailComponent,
} from '../rails/dashboard-rail.component';
import { DashboardRailSkeletonComponent } from '../rails/dashboard-rail-skeleton.component';

const NOT_INTERESTED = 'for-you-not-interested';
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
}

/**
 * `/workspace/for-you` (Settings → Labs → For you): what the viewer may
 * want to watch next, grouped by the watched title that recommends it, next
 * to the list of those titles. Switching a title off takes its cards away;
 * "Not interested" hides one card. Both are remembered per profile.
 */
@Component({
    selector: 'lib-for-you',
    imports: [
        DashboardRailComponent,
        DashboardRailSkeletonComponent,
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
        if (this.view().total > 0) {
            return 'ready';
        }
        if (this.loading() || !this.data.globalFavoritesLoaded()) {
            return 'loading';
        }
        return this.service.seeds().length === 0 ? 'no-seeds' : 'no-cards';
    });

    readonly rails = computed<ForYouRail[]>(() => {
        this.languageTick();
        const { top, groups } = this.view();
        const rails: ForYouRail[] = groups.map(({ seed, cards }) => ({
            id: `seed-${seed.key}`,
            label: this.translate.instant(
                seed.origin === 'favorite'
                    ? 'FOR_YOU.BECAUSE_FAVORITE'
                    : 'WORKSPACE.DASHBOARD.TMDB_RECOMMENDED_BECAUSE',
                { title: seed.title }
            ),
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
            noteKey:
                seed.origin === 'favorite'
                    ? 'FOR_YOU.SEED_FAVORITE'
                    : 'FOR_YOU.SEED_WATCHED',
            count: counts.get(seed.key) ?? 0,
            on: true,
        }));
        const muted = this.preferences.muted().map((entry) => ({
            key: entry.key,
            title: entry.title,
            posterUrl: null,
            icon: 'visibility_off',
            noteKey: 'FOR_YOU.SEED_MUTED',
            count: 0,
            on: false,
        }));
        return [...active, ...muted];
    });

    constructor() {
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
            this.languageTick();
            untracked(() => void this.service.load());
        });
    }

    setSeed(row: ForYouSeedRow, on: boolean): void {
        this.preferences.setMuted({ key: row.key, title: row.title }, !on);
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
}

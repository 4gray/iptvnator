import { AsyncPipe } from '@angular/common';
import {
    Component,
    DestroyRef,
    inject,
    input,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslateModule } from '@ngx-translate/core';
import {
    BehaviorSubject,
    catchError,
    map,
    of,
    startWith,
    switchMap,
    tap,
} from 'rxjs';
import { PlaylistsService } from '@iptvnator/services';
import {
    DetailIconButtonComponent,
    favoriteIcon,
} from '@iptvnator/ui/components';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import {
    matchesFavoriteById,
    normalizeStalkerSeriesFlag,
    StalkerSelectedVodItem,
} from '@iptvnator/portal/stalker/data-access';

type FavoriteButtonItem = StalkerSelectedVodItem & {
    name?: string;
    o_name?: string;
    cover?: string;
};

@Component({
    selector: 'app-favorites-button',
    templateUrl: './stalker-favorites-button.component.html',
    styleUrls: ['./stalker-favorites-button.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        AsyncPipe,
        DetailIconButtonComponent,
        MatIconModule,
        TranslateModule,
    ],
})
export class FavoritesButtonComponent {
    /** Filled heart when favourited, outline when not (UI-46). */
    protected readonly favoriteIcon = favoriteIcon;
    private playlistService = inject(PlaylistsService);
    private stalkerStore = inject(StalkerStore);

    readonly itemId = input.required<string>();
    readonly item = input.required<FavoriteButtonItem>();
    /** `icon`: the 44px heart of the cinematic action row. */
    readonly appearance = input<'text' | 'icon'>('text');

    private readonly favoritesChanged$ = new BehaviorSubject<void>(undefined);

    private membership: boolean | null = null;

    readonly isFavorite$ = this.favoritesChanged$.pipe(
        switchMap(() => {
            const playlistId = this.stalkerStore.currentPlaylist()?._id;
            const read = playlistId
                ? this.playlistService.getPortalFavorites(playlistId)
                : of([]);
            return read.pipe(
                map((favorites) =>
                    favorites.some((favorite) =>
                        matchesFavoriteById(
                            favorite,
                            this.itemId(),
                            this.favoriteContext()
                        )
                    )
                ),
                startWith(null),
                catchError(() => of(null))
            );
        }),
        tap((member) => (this.membership = member))
    );

    constructor() {
        const refresh = () => this.favoritesChanged$.next();
        window.addEventListener('iptvnator-favorites-changed', refresh);
        window.addEventListener('iptvnator-profile-switched', refresh);
        inject(DestroyRef).onDestroy(() => {
            window.removeEventListener('iptvnator-favorites-changed', refresh);
            window.removeEventListener('iptvnator-profile-switched', refresh);
        });
    }

    private favoriteContext() {
        return {
            ...this.item(),
            favoriteContentType: this.stalkerStore.selectedContentType() as
                'vod' | 'series',
            id: this.itemId(),
        };
    }
    removeFromFavorites() {
        if (this.membership !== true) return;
        this.stalkerStore.removeFromFavorites(
            this.itemId(),
            () => this.favoritesChanged$.next(),
            this.favoriteContext()
        );
    }

    addToFavorites() {
        if (this.membership !== false) return;
        const item = this.item();
        const favoriteBase = {
            ...item,
            title: item.info?.name ?? item.name ?? item.o_name,
            cover: item.info?.movie_image ?? item.cover,
            added_at: new Date().toISOString(),
        };

        if (this.stalkerStore.selectedContentType() === 'vod') {
            this.stalkerStore.addToFavorites(
                {
                    ...favoriteBase,
                    id: item.id,
                    category_id: item.category_id ?? 'vod',
                    series: item.series,
                    is_series: normalizeStalkerSeriesFlag(item.is_series),
                },
                () => {
                    this.favoritesChanged$.next();
                }
            );
            return;
        }

        this.stalkerStore.addToFavorites(
            {
                ...favoriteBase,
                series_id: item.id,
                category_id: 'series',
            },
            () => {
                this.favoritesChanged$.next();
            }
        );
    }

    forceRefresh() {
        // Exposed for callers that need manual refresh after external updates.
        if (this.stalkerStore.currentPlaylist()?._id) {
            this.favoritesChanged$.next();
        }
    }
}

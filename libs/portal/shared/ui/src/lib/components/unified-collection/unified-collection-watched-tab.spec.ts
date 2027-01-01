import { Component, signal, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    UnifiedFavoritesDataService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { DialogService } from '@iptvnator/ui/components';
import {
    UnifiedCollectionItem,
    WorkspaceViewCommandService,
} from '@iptvnator/portal/shared/util';
import { UnifiedCollectionPageComponent } from './unified-collection-page.component';
import { UnifiedCollectionDetailDirective } from './unified-collection-detail.directive';

const source = { _id: 'watched-fixture', title: 'Watched fixture source' };
const movie: UnifiedCollectionItem = {
    uid: 'xtream::watched-fixture::movie:1',
    name: 'Completed movie fixture',
    sourceType: 'xtream',
    contentType: 'movie',
    xtreamId: 1,
    playlistId: source._id,
    playlistName: source.title,
};
const series: UnifiedCollectionItem = {
    ...movie,
    uid: 'xtream::watched-fixture::series:2',
    name: 'Completed series fixture',
    contentType: 'series',
    xtreamId: 2,
};

@Component({
    imports: [UnifiedCollectionPageComponent, UnifiedCollectionDetailDirective],
    template: `
        <app-unified-collection-page
            mode="recent"
            [playlistId]="source._id"
            [showWatchedTab]="true"
            [alternateContent]="watched ? watchedPane : null"
            (watchedTabSelected)="watched = $event"
        >
            <ng-template unifiedCollectionDetail let-item>
                <div class="watched-detail">{{ item.name }}</div>
            </ng-template>
        </app-unified-collection-page>
        <ng-template #watchedPane>
            <div data-collection-scroll="watched">
                <button (click)="page().onGridItemSelected(movie)">
                    Open completed movie
                </button>
            </div>
        </ng-template>
    `,
})
class WatchedCollectionHost {
    readonly source = source;
    readonly movie = movie;
    readonly page = viewChild.required(UnifiedCollectionPageComponent);
    watched = false;
}

describe('Watched collection tab', () => {
    const recent = { getRecentItems: jest.fn() };

    beforeEach(() => {
        recent.getRecentItems.mockReset().mockResolvedValue([movie, series]);
        window.history.replaceState({}, document.title);
        TestBed.configureTestingModule({
            imports: [WatchedCollectionHost, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                {
                    provide: Store,
                    useValue: {
                        selectSignal: (selector: unknown) =>
                            selector === selectAllPlaylistsMeta
                                ? signal([source])
                                : signal(
                                      selector === selectPlaylistsLoadingFlag
                                  ),
                    },
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        activePlaylist: signal(source),
                        getProviderForPlaylist: () => 'xtreams',
                    },
                },
                { provide: RuntimeCapabilitiesService, useValue: {} },
                { provide: UnifiedRecentDataService, useValue: recent },
                {
                    provide: UnifiedFavoritesDataService,
                    useValue: { getFavorites: async () => [] },
                },
                {
                    provide: WorkspaceViewCommandService,
                    useValue: { registerCommand: () => () => undefined },
                },
                { provide: DialogService, useValue: {} },
            ],
        });
        jest.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue(
            '/workspace/global-recent'
        );
    });

    it('switches the shared tabs and preserves a watched detail and its scroll snapshot during a history refresh', async () => {
        const fixture = TestBed.createComponent(WatchedCollectionHost);
        const root = (): HTMLElement => fixture.nativeElement;
        const settle = async () => {
            for (let turn = 0; turn < 10; turn++) {
                TestBed.tick();
                await Promise.resolve();
            }
            fixture.detectChanges();
        };
        const select = (value: string) => {
            const button = root().querySelector<HTMLButtonElement>(
                `.content-toggle [value="${value}"] button`
            );
            expect(button).not.toBeNull();
            button?.click();
        };
        fixture.detectChanges();
        await settle();
        const page = fixture.componentInstance.page();
        expect(page.selectedContentType()).toBe('movie');
        select('watched');
        await settle();
        expect(fixture.componentInstance.watched).toBe(true);
        expect(page.selectedContentType()).toBe('movie');
        expect(root().querySelector('app-unified-grid-tab')).toBeNull();
        select('series');
        await settle();
        expect(fixture.componentInstance.watched).toBe(false);
        expect(page.selectedContentType()).toBe('series');
        select('watched');
        await settle();
        const scroller = root().querySelector<HTMLElement>(
            '[data-collection-scroll="watched"]'
        );
        expect(scroller).not.toBeNull();
        if (!scroller) throw new Error('Expected the watched pane');
        scroller.scrollTop = 428;
        scroller.querySelector('button')?.click();
        await settle();
        expect(window.history.state.collectionScroll.positions.watched).toEqual(
            [0, 428]
        );
        expect(root().querySelector('.watched-detail')?.textContent).toContain(
            movie.name
        );
        expect(page.selectedContentType()).toBe('movie');
        // A retained title can disappear from history while its detail is open.
        recent.getRecentItems.mockResolvedValue([series]);
        page.onFavoritesChanged();
        await settle();
        expect(page.allItems()).toEqual([series]);
        expect(root().querySelector('.watched-detail')?.textContent).toContain(
            movie.name
        );
        expect(page.selectedContentType()).toBe('movie');
    });
});

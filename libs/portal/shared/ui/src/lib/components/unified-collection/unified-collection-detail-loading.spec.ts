import { Component, input, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideRouter } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';
import { DialogService } from '@iptvnator/ui/components';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import {
    OPEN_COLLECTION_DETAIL_STATE_KEY,
    OPEN_LIVE_COLLECTION_ITEM_STATE_KEY,
    ScopeToggleService,
    UnifiedCollectionItem,
    WorkspaceViewCommandService,
} from '@iptvnator/portal/shared/util';
import {
    CollectionMode,
    UnifiedCollectionDataService,
    UnifiedFavoritesDataService,
    UnifiedRecentDataService,
} from '@iptvnator/portal/shared/data-access';
import { UnifiedCollectionPageComponent } from './unified-collection-page.component';
import { UnifiedCollectionDetailDirective } from './unified-collection-detail.directive';

@Component({
    imports: [UnifiedCollectionPageComponent, UnifiedCollectionDetailDirective],
    template: `
        <app-unified-collection-page [mode]="mode()">
            <ng-template unifiedCollectionDetail let-item>
                <div class="detail-probe">{{ item.name }}</div>
            </ng-template>
        </app-unified-collection-page>
    `,
})
class DetailLoadingHostComponent {
    readonly mode = input<CollectionMode>('recent');
}

describe('collection detail handoff loading', () => {
    const recentData = {
        getRecentItems: jest.fn(),
        removeRecentItemsBatch: jest.fn(),
    };
    const favoritesData = {
        getFavorites: jest.fn(),
        clearFavorites: jest.fn(),
    };
    const dialog = { openConfirmDialog: jest.fn() };

    beforeEach(async () => {
        recentData.getRecentItems.mockReset();
        favoritesData.getFavorites.mockReset().mockResolvedValue([]);
        await TestBed.configureTestingModule({
            imports: [DetailLoadingHostComponent, TranslateModule.forRoot()],
            providers: [
                provideRouter([]),
                {
                    provide: Store,
                    useValue: { selectSignal: () => signal([]) },
                },
                { provide: MatSnackBar, useValue: { open: jest.fn() } },
                { provide: DialogService, useValue: dialog },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsEpg: false },
                },
                {
                    provide: ScopeToggleService,
                    useValue: { getScope: () => signal('all') },
                },
                {
                    provide: WorkspaceViewCommandService,
                    useValue: { registerCommand: () => () => undefined },
                },
                {
                    provide: UnifiedFavoritesDataService,
                    useValue: favoritesData,
                },
                { provide: UnifiedRecentDataService, useValue: recentData },
            ],
        }).compileComponents();
    });

    afterEach(() => window.history.replaceState({}, document.title));

    it.each(['favorites', 'recent'] as const)(
        'drops mounted %s rows, details and an outstanding clear when the profile moves',
        async (mode) => {
            const item: UnifiedCollectionItem = {
                uid: 'stalker::source::movie:1',
                name: 'First profile movie',
                contentType: 'movie',
                sourceType: 'stalker',
                playlistId: 'source',
                playlistName: 'Synthetic source',
                stalkerId: '1',
            };
            const next = {
                ...item,
                uid: 'stalker::source::movie:2',
                name: 'Second profile movie',
                stalkerId: '2',
            };
            const read =
                mode === 'favorites'
                    ? favoritesData.getFavorites
                    : recentData.getRecentItems;
            favoritesData.getFavorites.mockResolvedValue([item]);
            read.mockResolvedValueOnce([item]);
            window.history.replaceState(
                {
                    [OPEN_COLLECTION_DETAIL_STATE_KEY]: { item },
                    [OPEN_LIVE_COLLECTION_ITEM_STATE_KEY]: {
                        sourceType: 'm3u',
                        playlistId: 'source',
                        itemId: '3',
                    },
                },
                document.title
            );
            const fixture = TestBed.createComponent(DetailLoadingHostComponent);
            fixture.componentRef.setInput('mode', mode);
            fixture.detectChanges();
            await fixture.whenStable();
            const element = fixture.debugElement.children[0];
            const page =
                element.componentInstance as UnifiedCollectionPageComponent;
            const data = element.injector.get(UnifiedCollectionDataService);
            expect(page.selectedDetailItem()?.uid).toBe(item.uid);
            page.clearAllCurrent();
            const confirm = dialog.openConfirmDialog.mock.lastCall[0].onConfirm;

            let finishOld!: (rows: UnifiedCollectionItem[]) => void;
            let finishNew!: (rows: UnifiedCollectionItem[]) => void;
            read.mockReturnValueOnce(
                new Promise((resolve) => (finishOld = resolve))
            ).mockReturnValueOnce(
                new Promise((resolve) => (finishNew = resolve))
            );
            window.dispatchEvent(new Event('iptvnator-history-changed'));
            window.dispatchEvent(new Event('iptvnator-profile-switched'));
            expect(data.allItems()).toEqual([]);
            expect(
                fixture.nativeElement.querySelector('.detail-probe')
            ).toBeNull();
            expect(data.favoriteUidSet().size).toBe(0);
            expect(data.loadedRequest()).toBeNull();
            expect(page.selectedDetailItem()).toBeNull();
            expect(page.pendingAutoOpenLiveItem()).toBeNull();
            expect(page.isLoading()).toBe(true);
            expect(page.isReloading()).toBe(false);
            expect(
                window.history.state[OPEN_COLLECTION_DETAIL_STATE_KEY]
            ).toBeUndefined();
            expect(
                window.history.state[OPEN_LIVE_COLLECTION_ITEM_STATE_KEY]
            ).toBeUndefined();

            finishOld([item]);
            await fixture.whenStable();
            expect(page.allItems()).toEqual([]);
            expect(page.isLoading()).toBe(true);
            finishNew([next]);
            await new Promise((resolve) => setTimeout(resolve, 0));
            await fixture.whenStable();
            await confirm();
            expect(page.allItems()).toEqual([next]);
            expect(page.selectedDetailItem()).toBeNull();
            expect(recentData.removeRecentItemsBatch).not.toHaveBeenCalled();
            expect(favoritesData.clearFavorites).not.toHaveBeenCalled();
        }
    );

    it.each(['movie', 'series'] as const)(
        'selects the first shared %s received on an empty favorites page',
        async (contentType) => {
            const fixture = TestBed.createComponent(
                UnifiedCollectionPageComponent
            );
            fixture.componentRef.setInput('mode', 'favorites');
            fixture.detectChanges();
            await fixture.whenStable();
            expect(fixture.componentInstance.selectedContentType()).toBe(
                'live'
            );
            const item: UnifiedCollectionItem = {
                uid: `xtream::source::${contentType}:42`,
                name: 'Synthetic shared favorite',
                sourceType: 'xtream',
                contentType,
                playlistId: 'source',
                playlistName: 'Synthetic source',
                contentId: 42,
            };
            favoritesData.getFavorites.mockResolvedValueOnce([item]);

            window.dispatchEvent(new Event('iptvnator-favorites-changed'));
            await fixture.whenStable();

            expect(fixture.componentInstance.selectedContentType()).toBe(
                contentType
            );
            expect(fixture.componentInstance.currentTypeItems()).toEqual([
                item,
            ]);
            expect(fixture.componentInstance.showContentToggle()).toBe(false);
        }
    );

    it.each([
        ['xtream', 'movie'],
        ['xtream', 'series'],
        ['stalker', 'movie'],
        ['stalker', 'series'],
    ] as const)(
        'shows the detail skeleton while a %s %s handoff waits for recent items',
        async (sourceType, contentType) => {
            const item: UnifiedCollectionItem = {
                uid: `${sourceType}::source::${contentType}:77`,
                name: 'Dashboard title',
                contentType,
                sourceType,
                playlistId: 'source',
                playlistName: 'Source',
                xtreamId: 77,
                stalkerId: '77',
            };
            window.history.replaceState(
                { [OPEN_COLLECTION_DETAIL_STATE_KEY]: { item } },
                document.title
            );
            let resolveRecent!: (items: UnifiedCollectionItem[]) => void;
            recentData.getRecentItems.mockReturnValueOnce(
                new Promise((resolve) => (resolveRecent = resolve))
            );
            const hostFixture = TestBed.createComponent(
                DetailLoadingHostComponent
            );
            hostFixture.detectChanges();

            try {
                expect(
                    hostFixture.nativeElement.querySelector(
                        '[data-test-id="hero-skeleton"]'
                    )
                ).not.toBeNull();
                expect(
                    hostFixture.nativeElement.querySelector(
                        '.skeleton-list, .skeleton-grid, .collection-header, .detail-probe'
                    )
                ).toBeNull();
                // Opening provider detail still waits for collection validation.
                const page = hostFixture.debugElement.children[0]
                    .componentInstance as UnifiedCollectionPageComponent;
                expect(page.selectedDetailItem()).toBeNull();

                resolveRecent([item]);
                await new Promise((resolve) => setTimeout(resolve, 0));
                await hostFixture.whenStable();
                hostFixture.detectChanges();
                expect(
                    hostFixture.nativeElement.querySelector('.detail-probe')
                        ?.textContent
                ).toContain(item.name);
                expect(
                    hostFixture.nativeElement.querySelector(
                        '[data-test-id="hero-skeleton"]'
                    )
                ).toBeNull();
            } finally {
                resolveRecent([item]);
                hostFixture.destroy();
            }
        }
    );
});

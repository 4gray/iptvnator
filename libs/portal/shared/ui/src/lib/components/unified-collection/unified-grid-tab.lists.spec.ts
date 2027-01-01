import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MockPipe } from 'ng-mocks';
import { EMPTY, of } from 'rxjs';
import { FavoriteVodListsService } from '@iptvnator/portal/shared/data-access';
import {
    UnifiedCollectionItem,
    WorkspaceFavoriteFoldersPanel,
} from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';
import { CollectionItemActionsComponent } from '../collection-item-actions/collection-item-actions.component';
import { UnifiedGridTabComponent } from './unified-grid-tab.component';

const movie = (id: number, name: string) =>
    ({
        uid: `xtream::source-one::movie:${id}`,
        name,
        contentType: 'movie',
        sourceType: 'xtream',
        playlistId: 'source-one',
        playlistName: 'Synthetic source',
    }) as UnifiedCollectionItem;
const ITEMS = [movie(1, 'Synthetic one'), movie(2, 'Synthetic two')];

describe('UnifiedGridTabComponent favorite lists', () => {
    let fixture: ComponentFixture<UnifiedGridTabComponent>;
    const lists = signal<{ id: string; name: string }[]>([]);
    const memberships = new Map<string, string[]>();
    const store = {
        lists,
        load: jest.fn(async () => undefined),
        canList: () => true,
        listsOf: (item: UnifiedCollectionItem) => {
            lists();
            return memberships.get(item.uid) ?? [];
        },
        countIn: jest.fn(() => 0),
        setMember: jest.fn(async () => undefined),
    };

    beforeEach(async () => {
        lists.set([]);
        memberships.clear();
        store.load.mockClear();
        store.setMember.mockClear();
        await TestBed.configureTestingModule({
            imports: [UnifiedGridTabComponent],
            providers: [
                { provide: FavoriteVodListsService, useValue: store },
                {
                    provide: SettingsStore,
                    useValue: { showCoverTitles: signal(true) },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        onLangChange: of(),
                        onDefaultLangChange: EMPTY,
                        onTranslationChange: EMPTY,
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        })
            .overrideComponent(UnifiedGridTabComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .overrideComponent(CollectionItemActionsComponent, {
                remove: { imports: [TranslatePipe] },
                add: {
                    imports: [
                        MockPipe(
                            TranslatePipe,
                            (value: string | null | undefined) => value ?? ''
                        ),
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(UnifiedGridTabComponent);
        fixture.componentRef.setInput('items', ITEMS);
    });

    const titles = () =>
        fixture.debugElement
            .queryAll(By.css('.card-info .card-title'))
            .map((element) => element.nativeElement.textContent.trim());
    /** Opens the first poster's ⋮ menu; its items render in the overlay. */
    const openFirstMenu = async () => {
        (
            fixture.nativeElement.querySelector(
                '[data-test-id="collection-item-actions"]'
            ) as HTMLButtonElement
        ).click();
        fixture.detectChanges();
        await fixture.whenStable();
    };
    const overlay = (selector: string) =>
        document.querySelector(`.cdk-overlay-container ${selector}`);

    it('shows no list controls outside global favorites', async () => {
        fixture.detectChanges();
        await openFirstMenu();
        expect(
            overlay('[data-test-id="collection-item-remove"]')
        ).not.toBeNull();
        expect(overlay('[data-test-id="favorite-item-lists"]')).toBeNull();
        expect(store.load).not.toHaveBeenCalled();
    });

    it('offers "Add to list" in the poster menu, then filters the grid from the shell panel', async () => {
        fixture.componentRef.setInput('enableLists', true);
        fixture.componentRef.setInput('showListsRail', true);
        fixture.detectChanges();
        // The load defers a microtask so a profile switch can cancel it.
        await fixture.whenStable();
        fixture.detectChanges();
        expect(store.load).toHaveBeenCalled();
        await openFirstMenu();
        expect(overlay('[data-test-id="favorite-item-lists"]')).not.toBeNull();
        (
            document.querySelector('.cdk-overlay-backdrop') as HTMLElement
        )?.click();

        memberships.set(ITEMS[1].uid, ['weekend']);
        lists.set([{ id: 'weekend', name: 'Weekend' }]);
        fixture.detectChanges();

        const panel = TestBed.inject(WorkspaceFavoriteFoldersPanel).state();
        expect(panel?.kind).toBe('lists');
        expect(panel?.entries.map(({ id, count }) => [id, count])).toEqual([
            ['all', 2],
            ['unfiled', 1],
            ['weekend', 1],
        ]);

        panel?.onSelect('weekend');
        fixture.detectChanges();
        expect(titles()).toEqual(['Synthetic two']);
        expect(fixture.componentInstance.lists()?.currentList()?.name).toBe(
            'Weekend'
        );

        panel?.onSelect('unfiled');
        fixture.detectChanges();
        expect(titles()).toEqual(['Synthetic one']);
    });

    it('takes the panel down with the grid', () => {
        lists.set([{ id: 'weekend', name: 'Weekend' }]);
        fixture.componentRef.setInput('enableLists', true);
        fixture.componentRef.setInput('showListsRail', true);
        fixture.detectChanges();
        const panel = TestBed.inject(WorkspaceFavoriteFoldersPanel);
        expect(panel.state()?.kind).toBe('lists');

        fixture.destroy();
        expect(panel.state()).toBeNull();
    });

    it('keeps the lists out of the shell rail on Recently viewed', () => {
        lists.set([{ id: 'weekend', name: 'Weekend' }]);
        fixture.componentRef.setInput('mode', 'recent');
        fixture.componentRef.setInput('enableLists', true);
        fixture.detectChanges();
        expect(
            TestBed.inject(WorkspaceFavoriteFoldersPanel).state()
        ).toBeNull();
    });
});

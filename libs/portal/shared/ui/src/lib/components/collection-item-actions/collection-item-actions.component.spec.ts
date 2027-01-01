import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import type { FavoriteVodListsView } from '../favorite-vod-lists/favorite-vod-lists-view';
import { CollectionItemActionsComponent } from './collection-item-actions.component';

const ITEM = {
    uid: 'xtream::synthetic::movie:1',
    name: 'Synthetic film',
    contentType: 'movie',
    sourceType: 'xtream',
    playlistId: 'synthetic',
} as UnifiedCollectionItem;

describe('CollectionItemActionsComponent', () => {
    let fixture: ComponentFixture<CollectionItemActionsComponent>;
    let members: string[];
    let lists: Pick<
        FavoriteVodListsView,
        'isMember' | 'toggle' | 'create' | 'inAnyList'
    >;

    beforeEach(async () => {
        members = [];
        lists = {
            isMember: (_item, id) => members.includes(id),
            inAnyList: () => members.length > 0,
            toggle: jest.fn().mockResolvedValue(undefined),
            create: jest.fn().mockResolvedValue(undefined),
        };
        await TestBed.configureTestingModule({
            imports: [
                CollectionItemActionsComponent,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(CollectionItemActionsComponent);
        fixture.componentRef.setInput('item', ITEM);
        fixture.componentRef.setInput(
            'lists',
            lists as unknown as FavoriteVodListsView
        );
    });

    it('favorites a recently viewed title before it joins a list', async () => {
        const favorite = signal(false);
        const ensureFavorite = jest.fn(async () => {
            favorite.set(true);
            return true;
        });
        fixture.componentRef.setInput('mode', 'recent');
        fixture.componentRef.setInput('ensureFavorite', ensureFavorite);

        await fixture.componentInstance.toggleList('weekend');

        expect(ensureFavorite).toHaveBeenCalledWith(ITEM);
        expect(lists.toggle).toHaveBeenCalledWith(ITEM, 'weekend');
    });

    it('leaves the list alone when the title could not be favorited', async () => {
        fixture.componentRef.setInput('mode', 'recent');
        fixture.componentRef.setInput(
            'ensureFavorite',
            jest.fn().mockResolvedValue(false)
        );

        await fixture.componentInstance.toggleList('weekend');

        expect(lists.toggle).not.toHaveBeenCalled();
    });

    it("favorites a new list's first title only once the list is confirmed", async () => {
        const ensureFavorite = jest.fn().mockResolvedValue(true);
        fixture.componentRef.setInput('mode', 'recent');
        fixture.componentRef.setInput('ensureFavorite', ensureFavorite);

        await fixture.componentInstance.createList();

        // Opening the dialog changes nothing; its confirm runs the step.
        expect(ensureFavorite).not.toHaveBeenCalled();
        const [items, beforeSave] = (lists.create as jest.Mock).mock.calls[0];
        expect(items).toEqual([ITEM]);
        await expect(beforeSave()).resolves.toBe(true);
        expect(ensureFavorite).toHaveBeenCalledWith(ITEM);
    });

    it('takes a title out of a list without touching its favorite', async () => {
        members = ['weekend'];
        const ensureFavorite = jest.fn();
        fixture.componentRef.setInput('mode', 'recent');
        fixture.componentRef.setInput('ensureFavorite', ensureFavorite);

        await fixture.componentInstance.toggleList('weekend');

        expect(ensureFavorite).not.toHaveBeenCalled();
        expect(lists.toggle).toHaveBeenCalledWith(ITEM, 'weekend');
    });

    it('names the trigger after the title', () => {
        fixture.detectChanges();
        const trigger = fixture.nativeElement.querySelector(
            '[data-test-id="collection-item-actions"]'
        ) as HTMLButtonElement;
        expect(trigger.getAttribute('aria-label')).toContain(
            'WORKSPACE.GLOBAL_FAVORITES.ITEM_ACTIONS'
        );
    });
});

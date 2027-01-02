import { TestBed } from '@angular/core/testing';
import { ChannelVisibilityService } from '@iptvnator/m3u-state';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    emptyChannelVisibility,
    type ChannelVisibilityState,
} from '@iptvnator/shared/interfaces';
import { editorCatalog } from '../testing/editor-catalog.fixture';
import { ChannelEditorStore } from './channel-editor.store';

describe('ChannelEditorStore', () => {
    let saved: ChannelVisibilityState;
    const update = jest.fn();
    const error = jest.fn();
    const setCategoriesHidden = jest.fn();
    let store: ChannelEditorStore;

    const catalog = () => editorCatalog({ setCategoriesHidden });
    const hidden = () =>
        catalog()
            .channels.filter(store.isHidden())
            .map(({ key }) => key);
    const channel = (key: string) =>
        catalog().channels.filter((item) => item.key === key);

    beforeEach(() => {
        saved = emptyChannelVisibility();
        error.mockReset();
        setCategoriesHidden.mockReset().mockResolvedValue(undefined);
        update.mockReset().mockImplementation(async (_id, edit) => {
            saved = edit(saved);
            return saved;
        });
        TestBed.configureTestingModule({
            providers: [
                ChannelEditorStore,
                {
                    provide: ChannelVisibilityService,
                    useValue: { update },
                },
                { provide: NotificationService, useValue: { error } },
            ],
        });
        store = TestBed.inject(ChannelEditorStore);
        store.open(catalog());
    });

    it('never sends local category edits for a server-managed selection', () => {
        store.open(
            editorCatalog({
                setCategoriesHidden,
                categoriesManagedRemotely: true,
            })
        );
        store.setCategoriesHidden(['news'], true);
        expect(store.isCategoryHidden('news')).toBe(false);
        expect(store.lastChange()).toBeNull();
        expect(setCategoriesHidden).not.toHaveBeenCalled();
    });

    it('hides at once, saves in the background and undoes', async () => {
        store.setHidden(channel('n1'), true);
        expect(hidden()).toEqual(['n1']);
        expect(store.lastChange()).toMatchObject({
            labelKey: 'CHANNEL_VISIBILITY.CHANNEL_HIDDEN',
            params: { name: 'Alpha HD' },
        });
        await store.settled();
        expect(Object.keys(saved.entries)).toEqual(['n1']);

        store.undo();
        expect(hidden()).toEqual([]);
        await store.settled();
        expect(saved.entries).toEqual({});
        expect(store.lastChange()).toBeNull();
    });

    it('records nothing when nothing changes', () => {
        store.setHidden(channel('n1'), false);
        store.setCategoriesHidden(['kids'], true);
        expect(store.lastChange()).toBeNull();
        expect(update).not.toHaveBeenCalled();
    });

    it('keeps only the selection in the categories it touches', async () => {
        store.keepOnly(channel('n1'));
        expect(hidden()).toEqual(['n2', 'n3']);
        expect(store.isOnlySelected('news')).toBe(true);
        expect(store.isOnlySelected('sports')).toBe(false);
        await store.settled();
        expect(saved.onlySelected).toEqual(['news']);
    });

    it('adds and removes a rule', () => {
        store.addRule('  sd ');
        expect(hidden()).toEqual(['n2', 's1', 'k1']);
        store.removeRule(store.rules()[0].id);
        expect(hidden()).toEqual([]);
        store.undo();
        expect(store.rules().map(({ pattern }) => pattern)).toEqual(['sd']);
    });

    it('holds new channels of a category back and lets them in again', () => {
        store.setOnlySelected('news', true);
        const arrived = { ...channel('n1')[0], key: 'n9', name: 'Zeta' };
        expect(store.isHidden()(arrived)).toBe(true);
        expect(hidden()).toEqual([]);
        store.setOnlySelected('news', false);
        expect(store.isHidden()(arrived)).toBe(false);
    });

    it('hides categories, new ones included', async () => {
        store.setCategoriesHidden(['news', 'kids'], true);
        await store.settled();
        expect(setCategoriesHidden).toHaveBeenLastCalledWith(['news'], true);
        store.undo();
        await store.settled();
        expect(setCategoriesHidden).toHaveBeenLastCalledWith(['news'], false);
        expect(store.isCategoryHidden('kids')).toBe(true);

        store.setHidesNewCategories(true);
        expect(store.isCategoryHidden('news')).toBe(false);
        expect(store.isCategoryHidden('later')).toBe(true);
        store.setCategoriesHidden(['later'], false);
        expect(store.isCategoryHidden('later')).toBe(false);
        store.undo();
        expect(store.isCategoryHidden('later')).toBe(true);
    });

    it('hides separator entries until the source keeps them', async () => {
        const separator = { ...channel('n1')[0], key: 'x', name: '### A ###' };
        expect(store.hidesSeparators()).toBe(true);
        expect(store.isHidden()(separator)).toBe(true);

        store.setHidesSeparators(false);
        await store.settled();
        expect(saved.separators).toBe('shown');
        expect(store.isHidden()(separator)).toBe(false);
        expect(store.lastChange()?.labelKey).toBe(
            'CHANNEL_VISIBILITY.SEPARATORS_SHOWN'
        );

        store.setHidesSeparators(true);
        expect(store.hidesSeparators()).toBe(true);
        expect(store.isHidden()(separator)).toBe(true);
    });

    it('returns to what is stored when a save fails', async () => {
        store.setHidden(channel('n1'), true);
        await store.settled();
        update.mockRejectedValueOnce(new Error('Synthetic write failure'));
        store.setHidden(channel('n2'), true);
        await store.settled();
        expect(hidden()).toEqual(['n1']);
        expect(store.lastChange()).toBeNull();
        expect(error).toHaveBeenCalledWith('CHANNEL_VISIBILITY.SAVE_FAILED');
    });

    it('keeps the edits queued behind a failed one', async () => {
        update.mockRejectedValueOnce(new Error('Synthetic write failure'));
        store.setHidden(channel('n1'), true);
        store.setHidden(channel('n2'), true);
        setCategoriesHidden.mockRejectedValueOnce(
            new Error('Synthetic write failure')
        );
        store.setCategoriesHidden(['news'], true);
        store.setCategoriesHidden(['sports'], true);
        await store.settled();
        expect(Object.keys(saved.entries)).toEqual(['n2']);
        expect(hidden()).toEqual(['n2']);
        expect(store.isCategoryHidden('news')).toBe(false);
        expect(store.isCategoryHidden('sports')).toBe(true);
        expect(store.lastChange()).toBeNull();
    });

    it('leaves a rejected edit out of an Undo queued behind it', async () => {
        store.setHidden(channel('n3'), true);
        await store.settled();
        update.mockRejectedValueOnce(new Error('Synthetic write failure'));
        store.setHidden(channel('n1'), true);
        store.setHidden(channel('n2'), true);
        store.undo();
        expect(hidden()).toEqual(['n1', 'n3']);
        await store.settled();
        expect(Object.keys(saved.entries)).toEqual(['n3']);
        expect(hidden()).toEqual(['n3']);
    });
});

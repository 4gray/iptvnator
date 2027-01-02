import { TestBed } from '@angular/core/testing';
import { ChannelVisibilityService } from '@iptvnator/m3u-state';
import { NotificationService } from '@iptvnator/services/notifications';
import { emptyChannelVisibility } from '@iptvnator/shared/interfaces';
import { PHONE_VIEWPORT_QUERY } from '@iptvnator/ui/breakpoints';
import { editorCatalog } from '../testing/editor-catalog.fixture';
import { ChannelEditorView } from './channel-editor-view';
import { ChannelEditorStore } from './channel-editor.store';
import { QUICK_SELECTIONS } from './channel-name-traits';

describe('ChannelEditorView', () => {
    let store: ChannelEditorStore;
    let view: ChannelEditorView;
    const catalog = editorCatalog();
    const channel = (key: string) => {
        const found = catalog.channels.find((item) => item.key === key);
        if (!found) throw new Error(key);
        return found;
    };
    const shown = () => view.shown().map(({ key }) => key);
    const selected = () => [...view.selection()].sort();

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                ChannelEditorStore,
                ChannelEditorView,
                {
                    provide: ChannelVisibilityService,
                    useValue: { update: async () => emptyChannelVisibility() },
                },
                { provide: NotificationService, useValue: {} },
            ],
        });
        store = TestBed.inject(ChannelEditorStore);
        view = TestBed.inject(ChannelEditorView);
        store.open(catalog);
    });

    it('counts and shows the channels of visible categories', () => {
        store.setHidden([channel('n1')], true);
        expect(view.counts()).toEqual({
            all: 5,
            visible: 4,
            hidden: 1,
            new: 1,
            hiddenCategories: 1,
        });
        view.filter.set('hidden');
        expect(shown()).toEqual(['n1']);
        view.filter.set('new');
        expect(shown()).toEqual(['n2']);
    });

    it('searches with the syntax rules use and ignores a broken one', () => {
        view.search('sd | delta');
        expect(shown()).toEqual(['n2', 's1', 's2']);
        view.search('re:(');
        expect(view.isNarrowed()).toBe(false);
        expect(shown()).toHaveLength(5);
    });

    it('picks one, several and a range across categories', () => {
        view.pick(channel('n2'), 'only');
        view.pick(channel('s1'), 'range');
        expect(selected()).toEqual(['n2', 'n3', 's1']);
        view.pick(channel('n3'), 'toggle');
        expect(selected()).toEqual(['n2', 's1']);
        view.pick(channel('s2'), 'only');
        expect(selected()).toEqual(['s2']);
        view.invertSelection();
        expect(selected()).toEqual(['n1', 'n2', 'n3', 's1']);
        view.clearSelection();
        expect(selected()).toEqual([]);
    });

    it('adds a range of check marks to what is already picked', () => {
        view.pick(channel('n1'), 'add-range');
        expect(selected()).toEqual(['n1']);
        view.pick(channel('n3'), 'toggle');
        view.pick(channel('s2'), 'add-range');
        expect(selected()).toEqual(['n1', 'n3', 's1', 's2']);
    });

    it('leaves folded channels out of the list, but not out of a search', () => {
        view.setFolded(['news'], true);
        expect(shown()).toHaveLength(5);

        view.layout.set('list');
        expect(shown()).toEqual(['s1', 's2']);
        view.active.set(channel('n2'));
        view.move('down', false);
        expect(view.active()?.key).toBe('s1');
        view.move('up', false);
        expect(view.active()?.key).toBe('s1');
        view.search('alpha');
        expect(shown()).toEqual(['n1', 'n2']);

        view.search('');
        view.toggleAllFolded();
        expect(view.allFolded()).toBe(true);
        expect(shown()).toEqual([]);
        view.toggleAllFolded();
        expect(shown()).toHaveLength(5);
    });

    it('acts on the selection only when the active channel is in it', () => {
        view.pick(channel('n1'), 'only');
        view.pick(channel('n2'), 'range');
        expect(view.targets().map(({ key }) => key)).toEqual(['n1', 'n2']);
        view.move('right', false);
        expect(view.targets().map(({ key }) => key)).toEqual(['s2']);
    });

    it('moves along columns on the board and across them in the list', () => {
        view.move('down', false);
        expect(view.active()?.key).toBe('n1');
        view.move('down', true);
        view.move('down', true);
        expect(selected()).toEqual(['n1', 'n2', 'n3']);
        view.move('down', false);
        expect(view.active()?.key).toBe('n3');
        view.move('right', false);
        expect(view.active()?.key).toBe('s2');
        view.move('right', false);
        expect(view.active()?.key).toBe('s2');

        view.layout.set('list');
        view.active.set(channel('n3'));
        view.move('down', false);
        expect(view.active()?.key).toBe('s1');
        view.move('up', false);
        expect(view.active()?.key).toBe('n3');
    });

    it('selects by kind and clears a search first', () => {
        const sd = QUICK_SELECTIONS.find(({ id }) => id === 'sd');
        if (!sd) throw new Error('missing');
        view.search('beta');
        expect(view.countOf(sd)).toBe(2);
        view.select(sd);
        expect(view.query()).toBe('');
        expect(selected()).toEqual(['n2', 's1']);
    });

    it('shortens names only on request', () => {
        expect(view.displayName('UK: Alpha HD')).toBe('UK: Alpha HD');
        view.cleanNames.set(true);
        expect(view.displayName('UK: Alpha HD')).toBe('Alpha');
    });

    it('opens as the board, and as the list on a phone', () => {
        expect(view.layout()).toBe('board');

        const original = window.matchMedia;
        window.matchMedia = ((query: string) => ({
            matches: query === PHONE_VIEWPORT_QUERY,
        })) as unknown as typeof window.matchMedia;
        try {
            TestBed.resetTestingModule();
            TestBed.configureTestingModule({
                providers: [
                    ChannelEditorStore,
                    ChannelEditorView,
                    { provide: ChannelVisibilityService, useValue: {} },
                    { provide: NotificationService, useValue: {} },
                ],
            });
            expect(TestBed.inject(ChannelEditorView).layout()).toBe('list');
        } finally {
            window.matchMedia = original;
        }
    });
});

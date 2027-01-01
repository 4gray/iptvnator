import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ChannelVisibilityService } from '@iptvnator/m3u-state';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import { FavoriteFolderDialogs } from '@iptvnator/portal/shared/ui';
import { ParentalLockService } from '@iptvnator/services';
import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { NotificationService } from '@iptvnator/services/notifications';
import { emptyChannelVisibility } from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { ChannelListUnsupportedError } from '../catalog/channel-editor-catalog.model';
import { ChannelEditorCatalogService } from '../catalog/channel-editor-catalog.service';
import { ChannelEditorStore } from '../state/channel-editor.store';
import { ChannelEditorView } from '../state/channel-editor-view';
import { editorCatalog } from '../testing/editor-catalog.fixture';
import { ChannelEditorPageComponent } from './channel-editor-page.component';

describe('ChannelEditorPageComponent', () => {
    let fixture: ComponentFixture<ChannelEditorPageComponent>;
    const load = jest.fn();
    const lockVersion = signal(0);
    const back = jest.fn();
    const move = jest.fn(async () => true);
    const find = (id: string) =>
        fixture.nativeElement.querySelector(
            `[data-test-id="${id}"]`
        ) as HTMLElement | null;
    const store = () => fixture.debugElement.injector.get(ChannelEditorStore);
    const view = () => fixture.debugElement.injector.get(ChannelEditorView);
    const press = async (key: string, init: KeyboardEventInit = {}) => {
        find('channel-editor-channels')?.dispatchEvent(
            new KeyboardEvent('keydown', { key, bubbles: true, ...init })
        );
        await fixture.whenStable();
    };

    async function open(inputs: Record<string, unknown> = {}) {
        fixture = TestBed.createComponent(ChannelEditorPageComponent);
        fixture.componentRef.setInput('sourceId', 'synthetic-source');
        for (const [name, value] of Object.entries(inputs))
            fixture.componentRef.setInput(name, value);
        await fixture.whenStable();
        await fixture.whenStable();
    }

    beforeEach(() => {
        jest.clearAllMocks();
        load.mockResolvedValue(
            editorCatalog({
                toFavorite: (channel) =>
                    ({ uid: channel.key }) as ReturnType<
                        ReturnType<typeof editorCatalog>['toFavorite']
                    >,
            })
        );
        // JSDOM has neither.
        Element.prototype.scrollTo = () => undefined;
        Object.assign(globalThis, {
            ResizeObserver: class {
                observe = () => undefined;
                disconnect = () => undefined;
            },
        });
        TestBed.configureTestingModule({
            imports: [ChannelEditorPageComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: ChannelEditorCatalogService,
                    useValue: { load, progress: signal(null) },
                },
                {
                    provide: ChannelVisibilityService,
                    useValue: { update: async () => emptyChannelVisibility() },
                },
                { provide: NotificationService, useValue: {} },
                {
                    provide: WorkspaceBackNavigationService,
                    useValue: { back, register: () => () => undefined },
                },
                { provide: FavoriteFolderDialogs, useValue: { move } },
                {
                    provide: ParentalLockService,
                    useValue: { version: lockVersion },
                },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: { supportsEpgMapping: false },
                },
            ],
        });
    });

    it('hides, undoes and steps back by keyboard', async () => {
        await open();
        await press('ArrowDown');
        await press(' ');
        await press('h', { code: 'KeyH' });
        expect(store().lastChange()?.params).toEqual({ name: 'Alpha HD' });
        await press('z', { code: 'KeyZ', ctrlKey: true });
        expect(store().lastChange()).toBeNull();

        await press('a', { code: 'KeyA', ctrlKey: true });
        expect(view().selection().size).toBe(5);
        await press('Escape');
        expect(view().selection().size).toBe(0);
        view().search('sd');
        await press('Escape');
        expect(view().query()).toBe('');
    });

    it('gives the strip below no room until there is something to do', async () => {
        await open();
        const strip = () =>
            fixture.nativeElement
                .querySelector('app-editor-action-bar')
                .classList.contains('editor-action-bar--idle');
        expect(strip()).toBe(true);
        view().pick(view().shown()[0], 'only');
        await fixture.whenStable();
        expect(strip()).toBe(false);
        view().clearSelection();
        view().search('sd');
        await fixture.whenStable();
        expect(strip()).toBe(false);
        view().search('');
        store().setHidden([view().shown()[0]], true);
        await fixture.whenStable();
        expect(strip()).toBe(false);
        expect(find('channel-editor-undo')).not.toBeNull();
    });

    it('starts on the filter the link names', async () => {
        await open({ filter: 'new' });
        expect(view().shown()).toHaveLength(1);
        await open({ filter: 'anything' });
        expect(view().filter()).toBe('all');
    });

    it('follows the source the header switches to', async () => {
        await open();
        view().search('sd');
        await press('ArrowDown');
        await press('h', { code: 'KeyH' });
        fixture.componentRef.setInput('sourceId', 'synthetic-other');
        await fixture.whenStable();
        await fixture.whenStable();

        expect(load).toHaveBeenLastCalledWith(
            'synthetic-other',
            expect.anything()
        );
        expect(view().query()).toBe('');
        expect(store().lastChange()).toBeNull();
        expect(view().active()).toBeNull();
    });

    it('retires the previous catalogue when only the active profile changes', async () => {
        setActivePersonalScope('profile:11111111-2222-3333-4444-555555555555');
        try {
            await open();
            view().search('sd');
            const next = editorCatalog({ channels: [], categories: [] });
            load.mockResolvedValue(next);
            setActivePersonalScope(
                'profile:66666666-7777-4888-9999-000000000000'
            );
            await fixture.whenStable();
            await fixture.whenStable();
            expect(load).toHaveBeenCalledTimes(2);
            expect(store().catalog()).toBe(next);
            expect(view().query()).toBe('');
            expect(view().shown()).toEqual([]);
        } finally {
            setActivePersonalScope('shared');
        }
    });

    it('stays on the channel when the same source loads again', async () => {
        await open();
        await press('ArrowDown');
        const before = view().active();
        load.mockResolvedValue(editorCatalog());
        lockVersion.update((version) => version + 1);
        await fixture.whenStable();
        await fixture.whenStable();
        expect(view().active()).not.toBe(before);
        expect(view().active()?.key).toBe(before?.key);
    });

    it('adds the whole selection to a folder', async () => {
        await open();
        view().pick(view().shown()[0], 'only');
        view().pick(view().shown()[1], 'range');
        await fixture.whenStable();
        const changed = jest.fn();
        window.addEventListener('iptvnator-favorites-changed', changed, {
            once: true,
        });
        const button = Array.from(
            find('channel-editor-actions')?.querySelectorAll('button') ?? []
        ).find((item) => item.textContent?.includes('ADD_TITLE'));
        button?.click();
        await fixture.whenStable();
        expect(move).toHaveBeenCalledWith([{ uid: 'n1' }, { uid: 'n2' }], {
            add: true,
        });
        expect(changed).toHaveBeenCalled();
    });

    it('returns to where the editor was opened from', async () => {
        await open();
        find('channel-editor-done')?.click();
        expect(back.mock.calls[0][0]()).toEqual(['/workspace', 'sources']);
    });

    it('offers a retry unless the portal cannot list its channels', async () => {
        load.mockRejectedValueOnce(new Error('Synthetic failure'));
        await open();
        const heading = () => fixture.nativeElement.textContent;
        expect(heading()).toContain('CHANNEL_VISIBILITY.LOAD_FAILED');
        expect(heading()).toContain('RETRY');

        load.mockRejectedValueOnce(new ChannelListUnsupportedError());
        await open();
        expect(heading()).toContain('CHANNEL_VISIBILITY.UNSUPPORTED');
        expect(heading()).not.toContain('RETRY');
    });

    describe('by pointer', () => {
        const all = (id: string) =>
            Array.from(
                document.querySelectorAll<HTMLElement>(`[data-test-id="${id}"]`)
            );
        const click = async (
            element: Element | null | undefined,
            init: MouseEventInit = {}
        ) => {
            expect(element).toBeTruthy();
            element?.dispatchEvent(
                new MouseEvent('click', { bubbles: true, ...init })
            );
            await fixture.whenStable();
        };
        const row = (name: string) =>
            all('channel-editor-row').find((item) =>
                item.textContent?.includes(name)
            );
        const within = (element: Element | undefined, id: string) =>
            element?.querySelector(`[data-test-id="${id}"]`);
        const button = (label: string) =>
            Array.from(document.querySelectorAll('button')).find((item) =>
                item.textContent?.includes(label)
            );
        const selection = () => [...view().selection()];
        const hidden = () =>
            editorCatalog()
                .channels.filter(store().isHidden())
                .map(({ key }) => key);

        beforeEach(async () => {
            // JSDOM has no layout, so the windows of rows would stay empty.
            Object.assign(globalThis, {
                ResizeObserver: class {
                    constructor(private readonly run: () => void) {}
                    observe = () => queueMicrotask(this.run);
                    disconnect = () => undefined;
                },
            });
            for (const side of ['clientHeight', 'clientWidth'] as const)
                jest.spyOn(HTMLElement.prototype, side, 'get').mockReturnValue(
                    900
                );
            await open();
            await new Promise(requestAnimationFrame);
            await fixture.whenStable();
        });
        afterEach(() => jest.restoreAllMocks());

        it('selects rows and hides one with its eye', async () => {
            await click(row('Alpha HD'));
            await click(row('Beta'), { shiftKey: true });
            expect(selection()).toEqual(['n1', 'n2', 'n3']);
            await click(row('Alpha SD'), { ctrlKey: true });
            expect(selection()).toEqual(['n1', 'n3']);
            await click(within(row('Delta'), 'channel-editor-pick'));
            expect(selection()).toEqual(['n1', 'n3', 's2']);
            await click(within(row('Gamma SD'), 'channel-editor-toggle'));
            expect(hidden()).toEqual(['s1']);
            expect(selection()).toHaveLength(3);
        });

        it('acts on the selection from the strip', async () => {
            await click(row('Alpha HD'));
            await click(find('channel-editor-hide'));
            expect(hidden()).toEqual(['n1']);
            await click(find('channel-editor-show'));
            expect(hidden()).toEqual([]);
            await click(find('channel-editor-keep-only'));
            expect(hidden()).toEqual(['n2', 'n3']);
            expect(selection()).toEqual([]);
            await click(find('channel-editor-undo'));
            expect(hidden()).toEqual([]);
            expect(document.activeElement).toBe(
                find('channel-editor-channels')
            );
        });

        it('edits the active channel in the details', async () => {
            await click(row('Alpha HD'));
            await click(
                find('channel-editor-details-visible')?.querySelector('button')
            );
            expect(hidden()).toEqual(['n1']);
            await click(find('channel-editor-similar'));
            expect(view().shown()).toHaveLength(2);
        });

        it('hides and shows categories in the rail', async () => {
            const box = (index: number) =>
                all('channel-editor-category')[index].querySelector(
                    'mat-checkbox'
                );
            const shown = () =>
                ['news', 'sports', 'kids'].filter(
                    (key) => !store().isCategoryHidden(key)
                );
            await click(box(0));
            expect(shown()).toEqual(['sports']);
            await click(box(1), { shiftKey: true });
            expect(shown()).toEqual([]);
            await click(find('channel-editor-show-categories'));
            expect(shown()).toEqual(['news', 'sports', 'kids']);
            await click(find('channel-editor-hide-categories'));
            expect(shown()).toEqual([]);
        });

        it('acts on one category from its menu', async () => {
            const choose = async (index: number) => {
                await click(all('channel-editor-column-menu')[0]);
                await click(
                    document.querySelectorAll('[role="menuitem"]')[index]
                );
            };
            await choose(0);
            expect(hidden()).toEqual(['n1', 'n2', 'n3']);
            await choose(1);
            expect(hidden()).toEqual([]);
            await choose(2);
            expect(store().isOnlySelected('news')).toBe(true);
            await choose(3);
            expect(store().isCategoryHidden('news')).toBe(true);
        });

        it('searches and leaves the field for the channels', async () => {
            const field = find('channel-editor-search') as HTMLInputElement;
            const type = async (text: string) => {
                field.value = text;
                field.dispatchEvent(new Event('input'));
                await fixture.whenStable();
            };
            const escape = () =>
                field.dispatchEvent(
                    new KeyboardEvent('keydown', { key: 'Escape' })
                );
            await press('/', { code: 'Slash' });
            expect(document.activeElement).toBe(field);
            await type('sd');
            expect(view().shown()).toHaveLength(2);
            await click(button('close'));
            expect(view().query()).toBe('');
            await type('nothing like this');
            expect(fixture.nativeElement.textContent).toContain(
                'CHANNELS.NO_CHANNELS_FOUND'
            );
            escape();
            expect(view().query()).toBe('');
            escape();
            await fixture.whenStable();
            expect(document.activeElement).toBe(
                find('channel-editor-channels')
            );
        });

        it('shows a hidden category by its spine and scrolls sideways', async () => {
            await click(find('channel-editor-hidden-categories'));
            await click(find('channel-editor-spine'));
            expect(store().isCategoryHidden('kids')).toBe(false);

            const board = find('channel-editor-board') as HTMLElement;
            const wheel = (deltaX: number, deltaY: number) =>
                board.dispatchEvent(
                    new WheelEvent('wheel', { deltaX, deltaY, bubbles: true })
                );
            wheel(50, 10);
            expect(board.scrollLeft).toBe(0);
            wheel(0, 40);
            expect(board.scrollLeft).toBe(40);
        });

        it('folds the categories of the list', async () => {
            const headings = () =>
                all('channel-editor-list-heading').map((heading) =>
                    heading
                        .querySelector('[data-test-id="channel-editor-fold"]')
                        ?.getAttribute('aria-expanded')
                );
            const pinned = () => find('channel-editor-list-pinned');
            view().layout.set('list');
            await fixture.whenStable();
            await new Promise(requestAnimationFrame);
            await fixture.whenStable();
            expect(headings()).toEqual(['true', 'true']);
            expect(pinned()?.textContent).toContain('News');

            await click(within(pinned() ?? undefined, 'channel-editor-fold'));
            expect(headings()).toEqual(['false', 'true']);
            expect(view().shown()).toHaveLength(2);

            // Opening a category from the rail unfolds it.
            await click(
                all('channel-editor-category')[0].querySelector(
                    'button.editor-rail__name'
                )
            );
            expect(headings()).toEqual(['true', 'true']);
            await click(find('channel-editor-fold-all'));
            expect(headings()).toEqual(['false', 'false']);
            expect(view().shown()).toEqual([]);
        });
    });
});

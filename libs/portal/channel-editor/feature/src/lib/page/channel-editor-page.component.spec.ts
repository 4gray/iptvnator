import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ChannelVisibilityService } from '@iptvnator/m3u-state';
import { EpgRuntimeBridgeService } from '@iptvnator/epg/data-access';
import { WorkspaceBackNavigationService } from '@iptvnator/portal/shared/data-access';
import { FavoriteFolderDialogs } from '@iptvnator/portal/shared/ui';
import { ParentalLockService } from '@iptvnator/services';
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
});

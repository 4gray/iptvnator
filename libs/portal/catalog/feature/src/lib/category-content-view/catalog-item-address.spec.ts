import { Location } from '@angular/common';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DefaultUrlSerializer, NavigationEnd, Router } from '@angular/router';
import type { PortalCatalogFacade } from '@iptvnator/portal/shared/util';
import { Subject } from 'rxjs';
import { createCatalogItemAddress } from './catalog-item-address';

type Item = { id: string; category_id?: string };
type Navigation = {
    trigger: 'imperative' | 'popstate';
    previousNavigation: object | null;
    finalUrl: ReturnType<DefaultUrlSerializer['parse']>;
};

describe('createCatalogItemAddress', () => {
    const serializer = new DefaultUrlSerializer();
    const originalState = window.history.state;

    function setup(
        options: {
            url?: string;
            trigger?: Navigation['trigger'];
            first?: boolean;
            enabled?: boolean;
            resolve?: (id: string) => Promise<Item | null>;
            locked?: boolean;
            withoutAddress?: boolean;
        } = {}
    ) {
        let url = options.url ?? '/workspace/stalker/s1/vod/5';
        const selectedItem = signal<Item | null>(null);
        const enabled = signal(options.enabled ?? true);
        const playlist = signal<{ id: string } | null>({ id: 's1' });
        const contentType = signal('vod');
        const events = new Subject<unknown>();
        const navigation = signal<Navigation | null>({
            trigger: options.trigger ?? 'imperative',
            previousNavigation: options.first === false ? {} : null,
            finalUrl: serializer.parse(url),
        });
        const replaceState = jest.fn((path: string) => {
            url = path;
        });
        const resolve = jest.fn(
            options.resolve ?? (async (id: string) => ({ id }))
        );
        const selectItem = jest.fn((item: Item) => {
            selectedItem.set(item);
            return null;
        });
        const refreshSnapshotSelection = jest.fn();
        const catalog = {
            selectedItem,
            playlist,
            contentType,
            selectItem,
            refreshSnapshotSelection,
            itemAddress: options.withoutAddress
                ? undefined
                : {
                      enabled,
                      idOf: (item: Item | null | undefined) => item?.id ?? '',
                      resolve,
                  },
        } as unknown as PortalCatalogFacade<unknown, Item, Item>;

        TestBed.configureTestingModule({
            providers: [
                {
                    provide: Router,
                    useValue: {
                        events,
                        lastSuccessfulNavigation: navigation,
                        parseUrl: (value: string) => serializer.parse(value),
                        serializeUrl: (
                            tree: ReturnType<typeof serializer.parse>
                        ) => serializer.serialize(tree),
                    },
                },
                {
                    provide: Location,
                    useValue: { path: () => url, replaceState },
                },
            ],
        });
        const address = TestBed.runInInjectionContext(() =>
            createCatalogItemAddress(catalog, () => options.locked === true)
        );
        const settle = async () => {
            TestBed.tick();
            await Promise.resolve();
            await Promise.resolve();
            TestBed.tick();
        };
        return {
            address,
            contentType,
            enabled,
            events,
            playlist,
            refreshSnapshotSelection,
            replaceState,
            resolve,
            selectItem,
            selectedItem,
            settle,
            url: () => url,
        };
    }

    afterEach(() => {
        window.history.replaceState(originalState, '');
        TestBed.resetTestingModule();
    });

    it('does nothing for a catalog without an address', () => {
        const { address, replaceState } = setup({ withoutAddress: true });

        address.open();
        address.cancel();
        TestBed.tick();

        expect(replaceState).not.toHaveBeenCalled();
    });

    it('names the open detail on the current entry and keeps its state', async () => {
        window.history.replaceState({ stalkerReturnTo: '/favorites' }, '');
        const { selectedItem, settle, url, replaceState } = setup({
            url: '/workspace/stalker/s1/vod/5?q=sol#stalker-related-3',
        });

        selectedItem.set({ id: '42' });
        await settle();

        expect(url()).toBe(
            '/workspace/stalker/s1/vod/5?q=sol&item=42#stalker-related-3'
        );
        expect(replaceState).toHaveBeenLastCalledWith(expect.any(String), '', {
            stalkerReturnTo: '/favorites',
        });

        selectedItem.set(null);
        await settle();

        expect(url()).toBe(
            '/workspace/stalker/s1/vod/5?q=sol#stalker-related-3'
        );
    });

    it('leaves the address alone while titles cannot be read back', async () => {
        const { enabled, selectedItem, settle, replaceState, url } = setup({
            enabled: false,
            url: '/workspace/stalker/s1/vod/5?item=7',
        });

        selectedItem.set({ id: '42' });
        await settle();
        expect(replaceState).not.toHaveBeenCalled();

        enabled.set(true);
        await settle();
        expect(url()).toBe('/workspace/stalker/s1/vod/5?item=42');
    });

    it('puts the detail back after the router rewrote the address', async () => {
        const { events, selectedItem, settle, url, replaceState } = setup();
        selectedItem.set({ id: '42' });
        await settle();
        replaceState('/workspace/stalker/s1/vod/5?item=7');

        events.next(new NavigationEnd(2, '/a', '/a'));

        expect(url()).toBe('/workspace/stalker/s1/vod/5?item=42');
    });

    it.each([
        ['a reload', { first: true, trigger: 'imperative' as const }],
        ['browser Back', { first: false, trigger: 'popstate' as const }],
    ])('opens the named title after %s', async (_name, arrival) => {
        const view = setup({
            ...arrival,
            url: '/workspace/stalker/s1/vod/5?item=42',
        });

        view.address.open();
        await view.settle();

        expect(view.resolve).toHaveBeenCalledWith('42');
        expect(view.selectItem).toHaveBeenCalledWith({ id: '42' });
        expect(view.refreshSnapshotSelection).toHaveBeenCalled();
        expect(view.url()).toBe('/workspace/stalker/s1/vod/5?item=42');
    });

    it('ignores a parameter a navigation of the app carried along', async () => {
        const view = setup({
            first: false,
            url: '/workspace/stalker/s1/vod/6?item=42',
        });

        view.address.open();
        await view.settle();

        expect(view.resolve).not.toHaveBeenCalled();
        expect(view.url()).toBe('/workspace/stalker/s1/vod/6');
    });

    it('drops the parameter of a title that is unknown or locked', async () => {
        const unknown = setup({
            url: '/workspace/stalker/s1/vod/5?item=42',
            resolve: async () => null,
        });
        unknown.address.open();
        await unknown.settle();
        expect(unknown.selectItem).not.toHaveBeenCalled();
        expect(unknown.url()).toBe('/workspace/stalker/s1/vod/5');
        TestBed.resetTestingModule();

        const locked = setup({
            url: '/workspace/stalker/s1/vod/5?item=42',
            locked: true,
        });
        locked.address.open();
        await locked.settle();
        expect(locked.selectItem).not.toHaveBeenCalled();
        expect(locked.url()).toBe('/workspace/stalker/s1/vod/5');
    });

    it('survives a copy that cannot be read', async () => {
        const view = setup({
            url: '/workspace/stalker/s1/vod/5?item=42',
            resolve: async () => {
                throw new Error('database is closed');
            },
        });

        view.address.open();
        await view.settle();

        expect(view.selectItem).not.toHaveBeenCalled();
    });

    it.each([
        [
            'was cancelled',
            (view: ReturnType<typeof setup>) => view.address.cancel(),
        ],
        ['outlived its view', () => TestBed.resetTestingModule()],
        [
            'belongs to another source',
            (view: ReturnType<typeof setup>) => view.playlist.set({ id: 's2' }),
        ],
        [
            'belongs to another section',
            (view: ReturnType<typeof setup>) => view.contentType.set('series'),
        ],
        [
            'lost to a title opened meanwhile',
            (view: ReturnType<typeof setup>) =>
                view.selectedItem.set({ id: '7' }),
        ],
    ])('drops an answer that %s', async (_name, interfere) => {
        let answer: (item: Item) => void = () => undefined;
        const view = setup({
            url: '/workspace/stalker/s1/vod/5?item=42',
            resolve: () => new Promise<Item>((done) => (answer = done)),
        });

        view.address.open();
        interfere(view);
        answer({ id: '42' });
        await view.settle();

        expect(view.selectItem).not.toHaveBeenCalled();
    });
});

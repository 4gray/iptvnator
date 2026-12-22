import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SettingsStore } from '@iptvnator/services';
import { StalkerCatalogSyncService } from '@iptvnator/portal/stalker/data-access';
import { createStalkerCatalogItemAddress } from './stalker-catalog-item-address';

describe('createStalkerCatalogItemAddress', () => {
    const originalElectron = window.electron;
    const lab = signal(true);
    const section = signal<string | null>('vod');
    const playlist = signal<{ _id?: string } | null>({ _id: 'source-1' });
    const dbGetStalkerCatalogItem = jest.fn();
    const copies = signal<Record<string, { types: Array<{ type: string }> }>>(
        {}
    );

    const create = () => {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SettingsStore,
                    useValue: { stalkerCatalogLab: lab },
                },
                {
                    provide: StalkerCatalogSyncService,
                    useValue: {
                        snapshot: (id: string) => copies()[id] ?? null,
                    },
                },
            ],
        });
        return TestBed.runInInjectionContext(() =>
            createStalkerCatalogItemAddress({
                selectedContentType: section,
                currentPlaylist: playlist,
            })
        );
    };

    beforeEach(() => {
        lab.set(true);
        section.set('vod');
        playlist.set({ _id: 'source-1' });
        copies.set({ 'source-1': { types: [{ type: 'vod' }] } });
        dbGetStalkerCatalogItem.mockReset();
        window.electron = {
            dbGetStalkerCatalogItem,
        } as unknown as typeof window.electron;
    });

    afterEach(() => {
        window.electron = originalElectron;
        TestBed.resetTestingModule();
    });

    it('reads a title of the open section from the local copy', async () => {
        dbGetStalkerCatalogItem.mockResolvedValue({
            id: '42',
            name: 'Solaris',
        });
        section.set('series');
        const address = create();

        expect(address.enabled()).toBe(true);
        await expect(address.resolve('42')).resolves.toEqual({
            id: '42',
            name: 'Solaris',
        });
        expect(dbGetStalkerCatalogItem).toHaveBeenCalledWith(
            'source-1',
            'series',
            '42'
        );
    });

    it('answers null for a title the copy does not hold', async () => {
        dbGetStalkerCatalogItem.mockResolvedValue(null);

        await expect(create().resolve('42')).resolves.toBeNull();
    });

    it('is off without the lab, outside movies and series, and in the browser', async () => {
        const address = create();

        lab.set(false);
        expect(address.enabled()).toBe(false);
        await expect(address.resolve('42')).resolves.toBeNull();

        lab.set(true);
        section.set('itv');
        expect(address.enabled()).toBe(false);

        section.set('vod');
        window.electron = undefined as unknown as typeof window.electron;
        TestBed.resetTestingModule();
        expect(create().enabled()).toBe(false);
        expect(dbGetStalkerCatalogItem).not.toHaveBeenCalled();
    });

    it('asks nothing before the source is known', async () => {
        playlist.set(null);

        await expect(create().resolve('42')).resolves.toBeNull();
        expect(dbGetStalkerCatalogItem).not.toHaveBeenCalled();
    });

    it('takes the id of the open detail as the portal wrote it', () => {
        const address = create();

        expect(address.idOf({ id: ' 42:7 ' })).toBe('42:7');
        expect(address.idOf({ id: 42 })).toBe('42');
        expect(address.idOf(null)).toBe('');
    });

    it('names no detail of a source or section that was never copied', () => {
        const address = create();

        section.set('series');
        expect(address.idOf({ id: '42' })).toBe('');

        section.set('vod');
        copies.set({});
        expect(address.idOf({ id: '42' })).toBe('');
        expect(address.enabled()).toBe(true);
    });
});

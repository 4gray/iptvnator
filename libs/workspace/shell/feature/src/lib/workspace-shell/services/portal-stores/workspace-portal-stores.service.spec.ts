import { Injectable } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { WorkspacePortalStoresService } from './workspace-portal-stores.service';

@Injectable({ providedIn: 'root' })
class FakeXtreamStore {
    readonly kind = 'xtream';
}

@Injectable({ providedIn: 'root' })
class FakeStalkerStore {
    readonly kind = 'stalker';
}

jest.mock('./xtream-store-loader', () => ({ XtreamStore: FakeXtreamStore }));
jest.mock('./stalker-store-loader', () => ({ StalkerStore: FakeStalkerStore }));

describe('WorkspacePortalStoresService', () => {
    let service: WorkspacePortalStoresService;

    beforeEach(() => {
        TestBed.configureTestingModule({});
        service = TestBed.inject(WorkspacePortalStoresService);
    });

    it('preloads the store chunk without creating the store', async () => {
        await service.preloadXtream();
        await service.preloadStalker();

        expect(service.xtream()).toBeNull();
        expect(service.stalker()).toBeNull();
    });

    it('creates a preloaded store synchronously', async () => {
        await service.preloadXtream();
        await service.preloadStalker();

        const xtream = service.loadXtream();
        const stalker = service.loadStalker();

        expect(service.xtream()).toBe(TestBed.inject(FakeXtreamStore));
        expect(service.stalker()).toBe(TestBed.inject(FakeStalkerStore));
        await expect(xtream).resolves.toBe(service.xtream());
        await expect(stalker).resolves.toBe(service.stalker());
    });

    it('loads and creates a store that was not preloaded', async () => {
        expect(service.xtream()).toBeNull();

        const store = await service.loadXtream();

        expect(store).toBe(TestBed.inject(FakeXtreamStore));
        expect(service.xtream()).toBe(store);
        await expect(service.loadXtream()).resolves.toBe(store);
    });

    it('loads only the store of a portal provider', async () => {
        service.loadFor('stalker');
        service.loadFor('playlists');
        service.loadFor(undefined);
        await service.preloadStalker();
        await Promise.resolve();

        expect(service.stalker()).toBe(TestBed.inject(FakeStalkerStore));
        expect(service.xtream()).toBeNull();
    });
});

import { fileURLToPath } from 'node:url';
import { EnvironmentInjector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

function fakeSync(initial: boolean, fails = false) {
    const enabled = signal(initial);
    return {
        enabled,
        setEnabled: jest.fn(async (value: boolean) => {
            if (fails) throw new Error('consent refused');
            enabled.set(value);
        }),
    };
}

const loaders = {
    activity: jest.fn(),
    favorites: jest.fn(),
    history: jest.fn(),
};
const path = (name: string) =>
    fileURLToPath(new URL(name, import.meta.url));

jest.unstable_mockModule(path('./activity-sync.providers.ts'), () => ({
    loadActivityRuntime: (...args: unknown[]) => loaders.activity(...args),
}));
jest.unstable_mockModule(path('./favorites-sync.providers.ts'), () => ({
    loadFavoritesRuntime: (...args: unknown[]) => loaders.favorites(...args),
}));
jest.unstable_mockModule(path('./history-sync.providers.ts'), () => ({
    loadHistoryRuntime: (...args: unknown[]) => loaders.history(...args),
}));
const { ProfileSeparationService } = await import('./profiles-separation');

describe('ProfileSeparationService', () => {
    function setup(syncs: {
        activity: ReturnType<typeof fakeSync>;
        favorites: ReturnType<typeof fakeSync>;
        history: ReturnType<typeof fakeSync>;
    }) {
        loaders.activity.mockResolvedValue(syncs.activity);
        loaders.favorites.mockResolvedValue(syncs.favorites);
        loaders.history.mockResolvedValue(syncs.history);
        return TestBed.inject(ProfileSeparationService);
    }

    beforeEach(() => {
        Object.values(loaders).forEach((loader) => loader.mockReset());
    });

    it('has no parts and is not all-on before the runtimes load', () => {
        const service = setup({
            activity: fakeSync(true),
            favorites: fakeSync(true),
            history: fakeSync(true),
        });
        expect(service.parts()).toBeNull();
        expect(service.allOn()).toBe(false);
        expect(service.busy()).toBe(false);
    });

    it('reports each domain after load and loads only once', async () => {
        const service = setup({
            activity: fakeSync(true),
            favorites: fakeSync(false),
            history: fakeSync(true),
        });
        const first = await service.load();
        expect(first).not.toBeNull();
        expect(await service.load()).toBe(first);
        expect(service.parts()).toEqual({
            activity: true,
            favorites: false,
            history: true,
        });
        expect(service.allOn()).toBe(false);
        expect(loaders.activity).toHaveBeenCalledTimes(1);
        expect(loaders.activity).toHaveBeenCalledWith(
            TestBed.inject(EnvironmentInjector)
        );
    });

    it('returns null on a failed load and retries on the next call', async () => {
        const service = setup({
            activity: fakeSync(true),
            favorites: fakeSync(true),
            history: fakeSync(true),
        });
        loaders.history.mockRejectedValueOnce(new Error('chunk failed'));
        expect(await service.load()).toBeNull();
        expect(service.parts()).toBeNull();
        expect(await service.load()).not.toBeNull();
        expect(service.allOn()).toBe(true);
    });

    it('enableAll turns on only the syncs that are off', async () => {
        const syncs = {
            activity: fakeSync(true),
            favorites: fakeSync(false),
            history: fakeSync(false),
        };
        const service = setup(syncs);
        expect(await service.enableAll()).toBe(true);
        expect(syncs.activity.setEnabled).not.toHaveBeenCalled();
        expect(syncs.favorites.setEnabled).toHaveBeenCalledWith(true);
        expect(syncs.history.setEnabled).toHaveBeenCalledWith(true);
        expect(service.allOn()).toBe(true);
        expect(service.busy()).toBe(false);
    });

    it('enableAll returns false when a sync refuses, and still tries the rest', async () => {
        const syncs = {
            activity: fakeSync(false, true),
            favorites: fakeSync(false),
            history: fakeSync(false),
        };
        const service = setup(syncs);
        expect(await service.enableAll()).toBe(false);
        expect(syncs.favorites.setEnabled).toHaveBeenCalled();
        expect(syncs.history.setEnabled).toHaveBeenCalled();
        expect(service.parts()?.activity).toBe(false);
        expect(service.busy()).toBe(false);
    });

    it('enableAll returns false when the runtimes cannot load', async () => {
        const service = setup({
            activity: fakeSync(false),
            favorites: fakeSync(false),
            history: fakeSync(false),
        });
        loaders.activity.mockRejectedValueOnce(new Error('offline'));
        expect(await service.enableAll()).toBe(false);
        expect(service.busy()).toBe(false);
    });

    it('enableAll ignores a call while another is running', async () => {
        const slow = fakeSync(false);
        let release!: () => void;
        slow.setEnabled.mockImplementation(
            () =>
                new Promise<void>((resolve) => {
                    release = () => {
                        slow.enabled.set(true);
                        resolve();
                    };
                })
        );
        const service = setup({
            activity: slow,
            favorites: fakeSync(true),
            history: fakeSync(true),
        });
        const running = service.enableAll();
        expect(service.busy()).toBe(true);
        expect(await service.enableAll()).toBe(false);
        await new Promise((resolve) => setTimeout(resolve, 0));
        release();
        expect(await running).toBe(true);
    });
});

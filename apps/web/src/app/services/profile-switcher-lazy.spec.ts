import { fileURLToPath } from 'node:url';
import {
    EnvironmentInjector,
    runInInjectionContext,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ProfileSwitcher } from '@iptvnator/services';

const connection = jest.fn();
const real = {
    available: signal(true),
    active: signal({ id: 'a', name: 'Ada' }),
    others: signal([{ id: 'b', name: 'Bo' }]),
    choose: jest.fn(async () => undefined),
    manage: jest.fn(),
};
let importFails = false;

jest.unstable_mockModule('@iptvnator/services/source-sync/connection', () => ({
    sourceConnection: () => connection(),
}));
jest.unstable_mockModule(
    fileURLToPath(new URL('./profile-switcher.ts', import.meta.url)),
    () => ({
        profileSwitcherFactory: () => {
            if (importFails) throw new Error('factory failed');
            return real;
        },
    })
);
const { lazyProfileSwitcherFactory } = await import('./profile-switcher-lazy');

function build(): ProfileSwitcher {
    return runInInjectionContext(
        TestBed.inject(EnvironmentInjector),
        lazyProfileSwitcherFactory
    );
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('lazyProfileSwitcherFactory', () => {
    beforeEach(() => {
        importFails = false;
        real.choose.mockClear();
        real.manage.mockClear();
    });

    it('stays empty without a server connection', async () => {
        connection.mockReturnValue(null);
        const switcher = build();
        await settle();
        expect(switcher.available()).toBe(false);
        expect(switcher.active()).toBeNull();
        expect(switcher.others()).toEqual([]);
        await switcher.choose('b');
        switcher.manage();
        expect(real.choose).not.toHaveBeenCalled();
        expect(real.manage).not.toHaveBeenCalled();
    });

    it('delegates to the real switcher once loaded for a connected server', async () => {
        connection.mockReturnValue({ url: 'https://server.test' });
        const switcher = build();
        expect(switcher.available()).toBe(false);
        await settle();
        expect(switcher.available()).toBe(true);
        expect(switcher.active()).toEqual({ id: 'a', name: 'Ada' });
        expect(switcher.others()).toEqual([{ id: 'b', name: 'Bo' }]);
        await switcher.choose('b');
        switcher.manage();
        expect(real.choose).toHaveBeenCalledWith('b');
        expect(real.manage).toHaveBeenCalledTimes(1);
    });

    it('stays empty when the real switcher fails to start', async () => {
        connection.mockReturnValue({ url: 'https://server.test' });
        importFails = true;
        const switcher = build();
        await settle();
        expect(switcher.available()).toBe(false);
        expect(switcher.active()).toBeNull();
        expect(switcher.others()).toEqual([]);
        await switcher.choose('b');
        expect(real.choose).not.toHaveBeenCalled();
    });
});

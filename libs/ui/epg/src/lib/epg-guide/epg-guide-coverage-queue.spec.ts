import { effect, Injector, signal, untracked } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { EPG_GUIDE_ROWS_FIRST_KILL_SWITCH_KEY } from './epg-guide-coverage-queue';
import { EpgGuideProgramsService } from './epg-guide-programs.service';
import {
    EPG_GUIDE_SOURCE,
    EpgGuideChannel,
    EpgGuideSource,
} from './epg-guide-source';

const CHUNK = 2000;

function rows(prefix: string, count: number): EpgGuideChannel[] {
    return Array.from({ length: count }, (_, index) => ({
        id: `${prefix}-${index}`,
        number: index + 1,
        name: `Sample ${index}`,
        logoUrl: null,
        epgKey: `${prefix}-${index}`,
    }));
}

async function flush(): Promise<void> {
    for (let turn = 0; turn < 10; turn++) await Promise.resolve();
}

describe('EpgGuideProgramsService coverage order', () => {
    /** Every host call in the order it was made. */
    let calls: string[];
    let pending: Array<{
        ids: string[];
        fromMs: number;
        resolve: (ids: Set<string>) => void;
        reject: (error: Error) => void;
    }>;
    const channels = signal<EpgGuideChannel[]>([]);
    const revision = signal(0);
    let source: EpgGuideSource;

    function createService(overrides: Partial<EpgGuideSource> = {}) {
        source = {
            channels,
            scopes: signal([]),
            scopeId: signal('all'),
            setScope: vi.fn(),
            activeChannelId: signal(null),
            activate: vi.fn(),
            revision,
            loadPrograms: async (window) => {
                calls.push(`rows ${window.channels[0].id}`);
                return new Map(window.channels.map(({ id }) => [id, []]));
            },
            loadCoverage: (window) => {
                const ids = window.channels.map(({ id }) => id);
                calls.push(`coverage ${ids[0]}`);
                return new Promise((resolve, reject) =>
                    pending.push({
                        ids,
                        fromMs: window.fromMs,
                        resolve,
                        reject,
                    })
                );
            },
            ...overrides,
        };
        TestBed.configureTestingModule({
            providers: [
                EpgGuideProgramsService,
                { provide: EPG_GUIDE_SOURCE, useValue: source },
            ],
        });
        const service = TestBed.inject(EpgGuideProgramsService);
        TestBed.flushEffects();
        return service;
    }

    const coverageCalls = () =>
        calls.filter((call) => call.startsWith('coverage'));

    beforeEach(() => {
        calls = [];
        pending = [];
        channels.set(rows('a', 2 * CHUNK + 5));
        revision.set(0);
    });

    afterEach(() => localStorage.clear());

    it('asks for the visible rows before the first coverage chunk', async () => {
        const service = createService();
        service.setWindow(1000, 2000);
        service.ensureLoaded(channels().slice(0, 3));
        expect(calls).toEqual(['rows a-0']);
        await flush();
        expect(calls).toEqual(['rows a-0', 'coverage a-0']);
        expect(pending[0].ids).toHaveLength(CHUNK);
    });

    it('asks for the visible rows first after a scope change through effects', async () => {
        const service = createService();
        service.setWindow(1000, 2000);
        // The guide component loads its rendered rows from an effect as well.
        effect(
            () => {
                const visible = channels().slice(0, 3);
                untracked(() => service.ensureLoaded(visible));
            },
            { injector: TestBed.inject(Injector) }
        );
        TestBed.flushEffects();
        await flush();
        pending[0].resolve(new Set());
        await flush();
        pending[1].resolve(new Set());
        await flush();
        pending[2].resolve(new Set());
        await flush();
        calls = [];

        channels.set(rows('b', 5));
        TestBed.flushEffects();
        await flush();
        expect(calls).toEqual(['rows b-0', 'coverage b-0']);
    });

    it('keeps one chunk in flight and lets a row request pass the unsent ones', async () => {
        const service = createService();
        service.setWindow(1000, 2000);
        await flush();
        expect(coverageCalls()).toEqual(['coverage a-0']);

        service.ensureLoaded(channels().slice(3000, 3003));
        expect(calls).toEqual(['coverage a-0', 'rows a-3000']);
        await flush();
        expect(coverageCalls()).toHaveLength(1);

        pending[0].resolve(new Set(['a-0']));
        await flush();
        expect(coverageCalls()).toEqual(['coverage a-0', 'coverage a-2000']);
        expect(service.coverageLoaded()).toBe(false);
        expect(service.isCovered('a-1')).toBe(true);

        pending[1].resolve(new Set());
        await flush();
        expect(service.coverageLoaded()).toBe(false);
        expect(service.isCovered('a-1')).toBe(true);

        pending[2].resolve(new Set(['a-4004']));
        await flush();
        expect(coverageCalls()).toHaveLength(3);
        expect(service.coverageLoaded()).toBe(true);
        expect(service.isCovered('a-0')).toBe(true);
        expect(service.isCovered('a-1')).toBe(false);
        expect(service.isCovered('a-4003')).toBe(false);
        expect(service.isCovered('a-4004')).toBe(true);
    });

    it.each([
        ['day', 'coverage a-0'],
        ['scope', 'coverage b-0'],
        ['revision', 'coverage a-0'],
    ])(
        'drops the unsent chunks and the late answer after a %s change',
        async (change, next) => {
            const service = createService();
            service.setWindow(1000, 2000);
            await flush();
            if (change === 'day') service.setWindow(3000, 4000);
            else if (change === 'scope') channels.set(rows('b', 5));
            else revision.set(1);
            TestBed.flushEffects();
            await flush();
            // The old chunk is still being answered: nothing joins it.
            expect(coverageCalls()).toHaveLength(1);

            pending[0].resolve(new Set());
            await flush();
            expect(coverageCalls()).toEqual(['coverage a-0', next]);
            if (change === 'day') expect(pending[1].fromMs).toBe(3000);
            expect(service.coverageLoaded()).toBe(false);
            expect(service.isCovered('a-1')).toBe(true);
        }
    );

    it('asks only for the last of several quick day steps', async () => {
        const service = createService();
        service.setWindow(1000, 2000);
        await flush();
        service.setWindow(2000, 3000);
        await flush();
        service.setWindow(3000, 4000);
        await flush();
        pending[0].resolve(new Set());
        await flush();
        expect(pending.map(({ fromMs }) => fromMs)).toEqual([1000, 3000]);
    });

    it('sends nothing more once the guide is destroyed', async () => {
        const service = createService();
        service.setWindow(1000, 2000);
        await flush();
        TestBed.resetTestingModule();
        pending[0].resolve(new Set());
        await flush();
        expect(coverageCalls()).toHaveLength(1);
        expect(service.coverageLoaded()).toBe(false);
    });

    it('leaves coverage unknown and stops after a rejected middle chunk', async () => {
        const service = createService();
        service.setWindow(1000, 2000);
        await flush();
        pending[0].resolve(new Set());
        await flush();
        pending[1].reject(new Error('Synthetic coverage failure'));
        await flush();
        expect(coverageCalls()).toHaveLength(2);
        expect(service.coverageLoaded()).toBe(false);
        expect(service.isCovered('a-1')).toBe(true);
        // The next day starts a new scan.
        service.setWindow(3000, 4000);
        await flush();
        expect(coverageCalls()).toHaveLength(3);
    });

    it('sends every chunk of a deferred source at once', () => {
        const service = createService({ deferredCoverage: true });
        service.setWindow(1000, 2000);
        service.setCoverageRequested(true);
        expect(pending.map(({ ids }) => ids.length)).toEqual([
            1000, 1000, 1000, 1000, 5,
        ]);
    });

    it('sends every chunk at once with the kill switch off', () => {
        localStorage.setItem(EPG_GUIDE_ROWS_FIRST_KILL_SWITCH_KEY, 'off');
        const service = createService();
        service.setWindow(1000, 2000);
        service.ensureLoaded(channels().slice(0, 3));
        expect(pending.map(({ ids }) => ids.length)).toEqual([
            1000, 1000, 1000, 1000, 5,
        ]);
        expect(calls.at(-1)).toBe('rows a-0');
    });
});

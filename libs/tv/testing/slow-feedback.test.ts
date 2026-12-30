import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useProgrammeGuide } from '@iptvnator/tv/feature/use-programme-guide';
import { useFavoritesSync } from '@iptvnator/tv/feature';
import { FavoritesError, ServerFavorites } from '@iptvnator/tv/data-access';
import type {
    Media,
    Program,
    ProviderClient,
    UserData,
} from '@iptvnator/tv/util';
import { context, liveItem, sharedData } from './favorites-fixture';

function dom(t: TestContext) {
    const previous = {
        document: globalThis.document,
        window: globalThis.window,
    };
    const page = new JSDOM('<div id="root"></div>', { url: 'https://tv.test' });
    Object.assign(globalThis, {
        document: page.window.document,
        window: page.window,
    });
    const root = document.getElementById('root')!;
    t.after(() => {
        render(null, root);
        Object.assign(globalThis, previous);
        page.window.close();
    });
    return root;
}
const delay = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));
const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((yes, no) => {
        resolve = yes;
        reject = no;
    });
    return { promise, resolve, reject };
};

test('selected guide marks pending, ignores late cancelled channel and reuses exact recent guide', async (t) => {
    const root = dom(t);
    const a = deferred<Program[]>();
    const b = deferred<Program[]>();
    const calls: AbortSignal[] = [];
    const second = { ...liveItem, id: 'second' };
    const client = {
        epg(item: Media, signal: AbortSignal) {
            calls.push(signal);
            return item.id === liveItem.id ? a.promise : b.promise;
        },
    } as ProviderClient;
    let result!: ReturnType<typeof useProgrammeGuide>;
    function View({ item }: { item: Media }) {
        result = useProgrammeGuide(item, { current: client }, 1, true);
        return null;
    }
    await act(() => render(h(View, { item: liveItem }), root));
    assert.equal(result.epgLoading, true);
    await act(() => delay(220));
    assert.equal(calls.length, 1);
    await act(() => render(h(View, { item: second }), root));
    assert.equal(result.epgLoading, true);
    assert.equal(calls[0].aborted, true);
    await act(() => delay(220));
    await act(async () => a.resolve([{ title: 'old', start: 1, end: 2 }]));
    assert.equal(result.epgLoading, true);
    assert.deepEqual([...result.epg], []);
    await act(async () => {
        b.resolve([{ title: 'new', start: 2, end: 3 }]);
        await delay(10);
    });
    assert.equal(result.epgLoading, false);
    assert.equal(result.epg[0].title, 'new');
    await act(() => render(h(View, { item: liveItem }), root));
    await act(() => render(h(View, { item: second }), root));
    assert.equal(result.epgLoading, false);
    assert.equal(result.epg[0].title, 'new');
    await act(() => delay(220));
    assert.equal(calls.length, 2);
});

test('returning to a channel after guide expiry clears stale listings on refresh failure', async (t) => {
    const root = dom(t);
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
    let calls = 0;
    const client = {
        async epg(item: Media, signal: AbortSignal): Promise<Program[]> {
            assert.equal(item.id, liveItem.id);
            assert.equal(signal.aborted, false);
            if (++calls > 1) throw new Error('Fixture unavailable');
            return [{ title: 'Sample 041', start: 1, end: 120000 }];
        },
    } as ProviderClient;
    let result!: ReturnType<typeof useProgrammeGuide>;
    function View({ item }: { item: Media }) {
        result = useProgrammeGuide(item, { current: client }, 1, true);
        return null;
    }
    const select = (item: Media) => act(() => render(h(View, { item }), root));
    const settle = () =>
        act(async () => {
            t.mock.timers.tick(220);
            await new Promise<void>((done) => setImmediate(done));
        });
    await select(liveItem);
    await settle();
    assert.equal(result.epg.length, 1);
    t.mock.timers.tick(60001);
    await select({ ...liveItem, id: 'second' });
    await select(liveItem);
    await settle();
    assert.equal(calls, 2);
    assert.equal(result.epgLoading, false);
    assert.match(result.epgError, /unavailable/);
    assert.deepEqual(result.epg, []);
});

for (const rejected of [false, true])
    test(`favorite pending is visible immediately, duplicate press coalesces; ${rejected ? 'denied rolls back' : 'offline intent persists'}`, async (t) => {
        const root = dom(t);
        let data = sharedData();
        const repo = {
            get data() {
                return data;
            },
        };
        const pending = deferred<typeof context>();
        const original = ServerFavorites.prototype.context;
        let calls = 0;
        ServerFavorites.prototype.context = () => {
            calls++;
            return pending.promise;
        };
        t.after(() => {
            ServerFavorites.prototype.context = original;
        });
        const viewSignal = new AbortController().signal;
        let result!: ReturnType<typeof useFavoritesSync>;
        let notice = '';
        function View() {
            result = useFavoritesSync(
                {
                    data,
                    repo: { current: repo },
                    storageReady: false,
                    namedProfile: false,
                    viewSignal,
                    ownsView: () => true,
                    update: async (change: (data: UserData) => UserData) => {
                        data = change(data);
                        render(h(View, {}), root);
                    },
                    favoriteNotice: {
                        setError: (message: string) => {
                            notice = message;
                        },
                        clearError: () => {
                            notice = '';
                        },
                    },
                } as unknown as Parameters<typeof useFavoritesSync>[0],
                true
            );
            return null;
        }
        await act(() => render(h(View, {}), root));
        let operation!: Promise<void>;
        await act(() => {
            operation = result.bindings.favorite(liveItem);
        });
        assert.equal(result.bindings.isFavorite(liveItem), true);
        assert.deepEqual(result.bindings.favoriteItems(), [liveItem]);
        await act(async () => {
            await result.bindings.favorite(liveItem);
        });
        assert.equal(calls, 1);
        await act(async () => {
            pending.reject(
                rejected
                    ? new FavoritesError('denied')
                    : Error('fixture offline')
            );
            await operation;
        });
        assert.equal(result.bindings.isFavorite(liveItem), !rejected);
        if (rejected) {
            assert.deepEqual(result.bindings.favoriteItems(), []);
            assert.equal(Object.values(data.sharedFavorites).length, 0);
            assert.match(notice, /not saved/);
        } else {
            assert.equal(
                Object.values(data.sharedFavorites)[0].record.pending.length,
                1
            );
            assert.equal(notice, '');
        }
    });

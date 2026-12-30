import { signal, type WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PlaylistActions } from '@iptvnator/m3u-state';
import {
    StalkerPortalDiscoveryService,
    StalkerSessionService,
} from '@iptvnator/portal/stalker/data-access';
import { DataService } from '@iptvnator/services';
import { PortalStatusService } from '@iptvnator/services/portal-status';
import { XtreamConnectionTestService } from '@iptvnator/services/xtream-connection-test';
import type { Playlist, PlaylistMeta } from '@iptvnator/shared/interfaces';
import { Subject } from 'rxjs';
import { provideImportStore } from '../add-playlist-dialog/import-store.stub';
import { createSourceListAdd, type SourceListAdd } from './source-list-add';

const xtream = (host: string, user: string) =>
    `http://${host}/get.php?username=${user}&password=pass-${user}`;
const MAC = '00:1A:79:AA:10:01';
const stalker = (host: string, mac = MAC) => `http://${host}/c/ ${mac}`;

/** A promise settled by the test. */
function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => (resolve = done));
    return { promise, resolve };
}

describe('createSourceListAdd', () => {
    let text: WritableSignal<string>;
    let list: SourceListAdd;
    let actions$: Subject<unknown>;
    /** Ids the "storage" refuses. */
    let refuse: (playlist: Playlist) => boolean;
    const store = { dispatch: jest.fn() };
    const xtreamTest = { test: jest.fn() };
    const portalStatus = { checkPortalStatusDetails: jest.fn() };
    const discovery = { discover: jest.fn() };
    const session = { publishImportedSession: jest.fn() };
    const data = { fetchPlaylistDefinition: jest.fn() };

    const saved = (): Playlist[] =>
        store.dispatch.mock.calls.map(([action]) => action.playlist);
    const states = () =>
        list
            .rows()
            .map((row) => [
                row.check?.verdict ?? null,
                row.check?.messageKey.split('.').pop() ?? null,
                row.ticked,
            ]);
    const flush = async () => {
        for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    };

    function open(lines: string[], playlists: Partial<PlaylistMeta>[] = []) {
        text = signal(lines.join('\n'));
        TestBed.configureTestingModule({
            providers: [
                ...provideImportStore(
                    store,
                    playlists as PlaylistMeta[],
                    actions$
                ),
                { provide: XtreamConnectionTestService, useValue: xtreamTest },
                { provide: PortalStatusService, useValue: portalStatus },
                { provide: StalkerPortalDiscoveryService, useValue: discovery },
                { provide: StalkerSessionService, useValue: session },
                { provide: DataService, useValue: data },
            ],
        });
        list = TestBed.runInInjectionContext(() =>
            createSourceListAdd({ text, autoImportEpg: signal(false) })
        );
    }

    beforeEach(() => {
        jest.resetAllMocks();
        actions$ = new Subject();
        refuse = () => false;
        store.dispatch.mockImplementation(({ playlist }) =>
            queueMicrotask(() =>
                actions$.next(
                    PlaylistActions.addPlaylistSettled({
                        playlistId: playlist._id,
                        saved: !refuse(playlist),
                    })
                )
            )
        );
        xtreamTest.test.mockResolvedValue({ status: 'active' });
        portalStatus.checkPortalStatusDetails.mockResolvedValue({
            status: 'active',
            expiresAtSeconds: null,
        });
    });

    afterEach(() => jest.useRealTimers());

    it('sends nothing before a button is pressed', () => {
        open([xtream('one.example.com', 'anna'), stalker('two.example.org')]);
        expect(list.active()).toBe(true);
        expect(list.ticked()).toHaveLength(2);
        expect(xtreamTest.test).not.toHaveBeenCalled();
        expect(discovery.discover).not.toHaveBeenCalled();
    });

    it('keeps what works ticked and says what is wrong with the rest', async () => {
        open([
            xtream('a.example.com', 'ok'),
            xtream('b.example.com', 'old'),
            xtream('c.example.com', 'bad'),
            stalker('d.example.org'),
            stalker('e.example.org'),
            'http://f.example.com/tv.m3u',
            'http://g.example.com/gone.m3u',
            'http://h.example.com/page.m3u',
        ]);
        xtreamTest.test.mockImplementation(({ username }) =>
            Promise.resolve({
                status: { ok: 'active', old: 'expired', bad: 'inactive' }[
                    username as 'ok'
                ],
            })
        );
        portalStatus.checkPortalStatusDetails.mockResolvedValue({
            status: 'active',
            expiresAtSeconds: 1_900_000_000,
        });
        discovery.discover.mockImplementation((url: string) =>
            Promise.resolve(
                url.includes('d.example')
                    ? {
                          status: 'resolved',
                          portalUrl: 'http://d.example.org/portal.php',
                          isFullStalkerPortal: false,
                      }
                    : { status: 'auth-rejected', error: new Error('refused') }
            )
        );
        data.fetchPlaylistDefinition.mockImplementation((url: string) =>
            url.includes('gone')
                ? Promise.reject({ status: 404 })
                : Promise.resolve({ count: url.includes('page') ? 0 : 1240 })
        );

        await list.check();

        expect(list.phase()).toBe('checked');
        expect(states()).toEqual([
            ['ok', 'ACTIVE_UNTIL', true],
            ['warn', 'EXPIRED_ON', false],
            ['fail', 'LOGIN_REJECTED', false],
            ['ok', 'PORTAL_OK', true],
            ['fail', 'MAC_REJECTED', false],
            ['ok', 'CHANNELS_COUNT', true],
            ['fail', 'HTTP', false],
            ['fail', 'NO_CHANNELS', false],
        ]);
        // An account can be added anyway. A refused MAC must not be stored,
        // and a link without a playlist has nothing to store.
        expect(list.rows().map((row) => row.selectable)).toEqual([
            true,
            true,
            true,
            true,
            false,
            true,
            false,
            false,
        ]);
    });

    it('names no past date for an account the server calls active', async () => {
        open([xtream('a.example.com', 'ok'), xtream('b.example.com', 'fine')]);
        xtreamTest.test.mockResolvedValue({ status: 'active' });
        portalStatus.checkPortalStatusDetails.mockResolvedValue({
            status: 'active',
            expiresAtSeconds: 1_577_836_800,
        });

        await list.check();

        expect(states()).toEqual([
            ['ok', 'ACTIVE', true],
            ['ok', 'ACTIVE', true],
        ]);
    });

    it('asks three servers at a time and each for one account at a time', async () => {
        open([
            xtream('a.example.com', 'a1'),
            xtream('a.example.com', 'a2'),
            xtream('b.example.com', 'b1'),
            xtream('c.example.com', 'c1'),
            xtream('d.example.com', 'd1'),
        ]);
        const pending = new Map<string, ReturnType<typeof deferred>>();
        xtreamTest.test.mockImplementation(({ username }) => {
            const answer = deferred();
            pending.set(username, answer);
            return answer.promise;
        });

        const done = list.check();
        await flush();
        expect([...pending.keys()]).toEqual(['a1', 'b1', 'c1']);

        pending.get('a1')?.resolve({ status: 'active' });
        await flush();
        expect([...pending.keys()]).toEqual(['a1', 'b1', 'c1', 'a2']);

        pending.get('b1')?.resolve({ status: 'active' });
        await flush();
        expect([...pending.keys()]).toContain('d1');

        for (const answer of pending.values())
            answer.resolve({ status: 'active' });
        await done;
        expect(list.progress()).toEqual({ done: 5, total: 5 });
    });

    it('does not wait for every account of a server that is down', async () => {
        jest.useFakeTimers();
        open([
            xtream('down.example.com', 'one'),
            xtream('down.example.com', 'two'),
            xtream('down.example.com', 'three'),
        ]);
        xtreamTest.test.mockReturnValue(new Promise(() => undefined));

        const done = list.check();
        await jest.advanceTimersByTimeAsync(10_000);
        await done;

        expect(xtreamTest.test).toHaveBeenCalledTimes(1);
        expect(states()).toEqual(
            Array.from({ length: 3 }, () => ['fail', 'NO_ANSWER', false])
        );
    });

    it('keeps the answers received before Stop', async () => {
        open([xtream('a.example.com', 'one'), xtream('a.example.com', 'two')]);
        xtreamTest.test
            .mockResolvedValueOnce({ status: 'active' })
            .mockReturnValueOnce(new Promise(() => undefined));

        const done = list.check();
        await flush();
        list.stop();
        await done;

        expect(list.phase()).toBe('checked');
        expect(list.busy()).toBe(false);
        expect(states()).toEqual([
            ['ok', 'ACTIVE', true],
            [null, null, true],
        ]);
    });

    it('checks again only what has not passed', async () => {
        open([xtream('a.example.com', 'one'), xtream('b.example.com', 'two')]);
        xtreamTest.test.mockImplementation(({ username }) =>
            Promise.resolve({
                status: username === 'one' ? 'active' : 'inactive',
            })
        );
        await list.check();
        xtreamTest.test.mockClear();
        xtreamTest.test.mockResolvedValue({ status: 'active' });

        await list.check();

        expect(xtreamTest.test).toHaveBeenCalledTimes(1);
        expect(list.ticked()).toHaveLength(2);
    });

    it('stores what is ticked, in the background, and reports both parts', async () => {
        open([
            xtream('a.example.com', 'one'),
            xtream('b.example.com', 'two'),
            stalker('c.example.org'),
            'http://d.example.com/tv.m3u',
        ]);
        discovery.discover.mockResolvedValue({
            status: 'resolved',
            portalUrl: 'http://c.example.org/portal.php',
            isFullStalkerPortal: true,
            token: 'token',
        });
        data.fetchPlaylistDefinition.mockResolvedValue({
            _id: 'fetched',
            count: 2,
            playlist: { items: [{}, {}] },
        });
        await list.check();
        list.tick(list.rows()[1].key, false);

        await list.add();

        expect(list.phase()).toBe('done');
        expect(
            store.dispatch.mock.calls.every(([action]) => action.inBackground)
        ).toBe(true);
        expect(saved()).toEqual([
            expect.objectContaining({
                title: 'a.example.com',
                serverUrl: 'http://a.example.com',
                username: 'one',
                password: 'pass-one',
            }),
            expect.objectContaining({
                macAddress: MAC,
                portalUrl: 'http://c.example.org/portal.php',
                stalkerToken: 'token',
                stalkerSessionIdentity: expect.any(String),
            }),
            expect.objectContaining({
                _id: 'fetched',
                title: 'd.example.com',
                autoImportEpg: false,
            }),
        ]);
        expect(session.publishImportedSession).toHaveBeenCalledTimes(1);
        // The playlist kept from the check is stored, not fetched again.
        expect(data.fetchPlaylistDefinition).toHaveBeenCalledTimes(1);
        expect(list.added()).toHaveLength(3);
        expect(list.notAdded().map((row) => row.source)).toEqual([
            xtream('b.example.com', 'two'),
        ]);
    });

    it('adds without checking, downloading only the playlists', async () => {
        open([
            xtream('a.example.com', 'one'),
            stalker('b.example.org'),
            'http://c.example.org/stalker_portal/c/ 00:1A:79:AA:10:02',
            'http://d.example.com/tv.m3u',
            'http://e.example.com/gone.m3u',
        ]);
        data.fetchPlaylistDefinition.mockImplementation((url: string) =>
            url.includes('gone')
                ? Promise.reject({ status: 404 })
                : Promise.resolve({ _id: 'fetched', count: 1 })
        );

        await list.add();

        expect(xtreamTest.test).not.toHaveBeenCalled();
        expect(discovery.discover).not.toHaveBeenCalled();
        expect(
            saved()
                .filter((playlist) => playlist.macAddress)
                .map(({ portalUrl, isFullStalkerPortal }) => ({
                    portalUrl,
                    isFullStalkerPortal,
                }))
        ).toEqual([
            {
                portalUrl: 'http://b.example.org/portal.php',
                isFullStalkerPortal: false,
            },
            {
                portalUrl:
                    'http://c.example.org/stalker_portal/server/load.php',
                isFullStalkerPortal: true,
            },
        ]);
        expect(list.added()).toHaveLength(4);
        expect(list.notAdded().map((row) => row.check?.messageKey)).toEqual([
            'HOME.SOURCE_LIST.STATUS.HTTP',
        ]);
    });

    it('does not call a source added that could not be saved', async () => {
        open([xtream('a.example.com', 'one'), xtream('b.example.com', 'two')]);
        refuse = (playlist) => playlist.username === 'two';

        await list.add();

        expect(list.added().map((row) => row.candidate.username)).toEqual([
            'one',
        ]);
        expect(list.notAdded()[0].check?.messageKey).toBe(
            'HOME.SOURCE_LIST.STATUS.NOT_SAVED'
        );
    });

    it('leaves out sources the user already has', () => {
        open(
            [
                xtream('a.example.com', 'one'),
                xtream('a.example.com', 'two'),
                stalker('b.example.org'),
                'http://c.example.com/tv.m3u',
            ],
            [
                { serverUrl: 'http://a.example.com', username: 'one' },
                {
                    portalUrl: 'http://b.example.org/portal.php',
                    macAddress: MAC,
                },
                { url: 'http://c.example.com/tv.m3u' },
            ]
        );
        expect(list.rows().map((row) => row.known)).toEqual([
            true,
            false,
            true,
            true,
        ]);
        expect(list.ticked()).toHaveLength(1);
    });
});

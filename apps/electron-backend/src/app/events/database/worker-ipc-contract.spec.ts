import { createHash } from 'node:crypto';
import {
    DB_WORKER_OPERATIONS,
    DbOperationEvent,
    MAIN_DISPATCHED_DB_WORKER_OPERATIONS,
} from '../../workers/database-worker.types';
import {
    operationId,
    playlistId,
    streams,
    workerIpcContractCases,
} from './worker-ipc-contract.spec-data';

type IpcHandler = (event: MockIpcEvent, ...args: unknown[]) => Promise<unknown>;

type MockIpcEvent = {
    sender: {
        isDestroyed: jest.Mock<boolean, []>;
        send: jest.Mock;
        session: { flushStorageData: jest.Mock };
    };
};

const mockRegisteredHandlers = new Map<string, IpcHandler>();
const mockWorkerRequest = jest.fn();
const mockWorkerCancel = jest.fn();
const mockGetDatabase = jest.fn();
const epgDatabasePath = '/synthetic/profile/iptvnator.db';

jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn((channel: string, handler: IpcHandler) => {
            mockRegisteredHandlers.set(channel, handler);
        }),
    },
}));

jest.mock('../../services/database-worker-client', () => ({
    epgSearchWorkerClient: {
        request: (...args: unknown[]) => mockWorkerRequest(...args),
    },
    databaseWorkerClient: {
        request: (...args: unknown[]) => mockWorkerRequest(...args),
        cancel: (...args: unknown[]) => mockWorkerCancel(...args),
    },
}));

jest.mock('../../services/source-server-config', () => ({
    readSourceServerConfig: () => ({ instanceId: 'activity-test-instance' }),
}));

jest.mock('../../database/connection', () => ({
    getDatabase: (...args: unknown[]) => mockGetDatabase(...args),
}));

async function importDatabaseEventModules(): Promise<void> {
    await import('./category.events');
    await import('./content.events');
    await import('./epg-db.events');
    await import('./favorites.events');
    await import('./playback-position.events');
    await import('./playlist.events');
    await import('./recently-viewed.events');
    await import('./stalker-catalog.events');
    await import('./tmdb.events');
    await import('./vod-sources.events');
    await import('./xtream.events');
}

function createIpcEvent(): MockIpcEvent {
    return {
        sender: {
            isDestroyed: jest.fn(() => false),
            send: jest.fn(),
            session: { flushStorageData: jest.fn() },
        },
    };
}

function getHandler(channel: string): IpcHandler {
    const handler = mockRegisteredHandlers.get(channel);

    if (!handler) {
        throw new Error(`Expected IPC handler for ${channel}`);
    }

    return handler;
}

function getLastWorkerRequestCall(): unknown[] {
    return mockWorkerRequest.mock.calls[
        mockWorkerRequest.mock.calls.length - 1
    ];
}

const rendererOperations = DB_WORKER_OPERATIONS.filter(
    (operation) => !MAIN_DISPATCHED_DB_WORKER_OPERATIONS.includes(operation)
);

describe('database worker IPC contract', () => {
    it('flushes parked DOM recovery before native catalog deletion', async () => {
        const event = createIpcEvent();
        await getHandler('DB_DELETE_XTREAM_CONTENT')(
            event,
            playlistId,
            operationId
        );
        expect(event.sender.session.flushStorageData).toHaveBeenCalledTimes(1);
        expect(
            event.sender.session.flushStorageData.mock.invocationCallOrder[0]
        ).toBeLessThan(mockWorkerRequest.mock.invocationCallOrder[0]);
    });

    it.each(['', '{"version":1}'])(
        'flushes durable deferred state before writing its native history journal (%s)',
        async (value) => {
            const event = createIpcEvent();
            await getHandler('DB_SET_APP_STATE')(
                event,
                'xtream-history-recovery:p',
                value
            );
            expect(event.sender.session.flushStorageData).toHaveBeenCalledTimes(
                1
            );
            expect(
                event.sender.session.flushStorageData.mock
                    .invocationCallOrder[0]
            ).toBeLessThan(mockWorkerRequest.mock.invocationCallOrder[0]);
        }
    );

    it.each([
        ['workspace:last-route', '/workspace'],
        ['workspace:last-route', ''],
    ])('does not flush unrelated app-state writes (%s)', async (key, value) => {
        const event = createIpcEvent();
        await getHandler('DB_SET_APP_STATE')(event, key, value);
        expect(event.sender.session.flushStorageData).not.toHaveBeenCalled();
    });

    it('keeps the native journal when persisting resolved DOM state fails', async () => {
        const event = createIpcEvent();
        event.sender.session.flushStorageData.mockImplementation(() => {
            throw new Error('storage flush failed');
        });
        await expect(
            getHandler('DB_SET_APP_STATE')(
                event,
                'xtream-history-recovery:p',
                ''
            )
        ).rejects.toThrow('storage flush failed');
        expect(mockWorkerRequest).not.toHaveBeenCalled();
    });

    it.each(['DB_CLEAR_RECENTLY_VIEWED', 'DB_CLEAR_PLAYLIST_RECENT_ITEMS'])(
        '%s persists dormant history before clearing native rows',
        async (channel) => {
            const event = createIpcEvent();
            await getHandler(channel)(event, playlistId);
            expect(event.sender.session.flushStorageData).toHaveBeenCalledTimes(
                1
            );
            expect(
                event.sender.session.flushStorageData.mock
                    .invocationCallOrder[0]
            ).toBeLessThan(mockWorkerRequest.mock.invocationCallOrder[0]);
        }
    );

    it('flushes deferred live history removals before writing the native batch', async () => {
        const event = createIpcEvent();
        await getHandler('DB_REMOVE_RECENT_ITEMS_BATCH')(event, [
            { playlistId, liveXtreamId: 42 },
        ]);
        expect(event.sender.session.flushStorageData).toHaveBeenCalledTimes(1);
        expect(
            event.sender.session.flushStorageData.mock.invocationCallOrder[0]
        ).toBeLessThan(mockWorkerRequest.mock.invocationCallOrder[0]);
    });

    it.each(['DB_CLEAR_RECENTLY_VIEWED', 'DB_CLEAR_PLAYLIST_RECENT_ITEMS'])(
        '%s does not acknowledge a clear when dormant state cannot be persisted',
        async (channel) => {
            const event = createIpcEvent();
            event.sender.session.flushStorageData.mockImplementation(() => {
                throw new Error('storage flush failed');
            });
            await expect(
                getHandler(channel)(event, playlistId)
            ).rejects.toThrow('storage flush failed');
            expect(mockWorkerRequest).not.toHaveBeenCalled();
        }
    );

    const previousProfile = process.env['IPTVNATOR_SOURCE_PROFILE'];
    beforeAll(() => {
        process.env['IPTVNATOR_SOURCE_PROFILE'] = createHash('sha256')
            .update('activity-test-instance')
            .digest('hex');
    });
    afterAll(() => {
        if (previousProfile === undefined)
            delete process.env['IPTVNATOR_SOURCE_PROFILE'];
        else process.env['IPTVNATOR_SOURCE_PROFILE'] = previousProfile;
    });

    beforeEach(async () => {
        jest.resetModules();
        mockRegisteredHandlers.clear();
        mockWorkerRequest.mockReset().mockResolvedValue({ success: true });
        mockWorkerCancel.mockReset().mockResolvedValue({ success: true });
        mockGetDatabase.mockReset().mockResolvedValue({
            $client: { name: epgDatabasePath },
        });

        await importDatabaseEventModules();
    });

    it('registers an IPC handler for every worker operation', () => {
        const registeredDbChannels = [...mockRegisteredHandlers.keys()]
            .filter(
                (channel) =>
                    ![
                        'DB_CANCEL_OPERATION',
                        'DB_RECOVER_LEGACY_PLAYLISTS',
                    ].includes(channel)
            )
            .sort();

        expect(registeredDbChannels).toEqual([...rendererOperations].sort());
        expect(
            mockRegisteredHandlers.has('DB_READ_STANDALONE_CATEGORY_SELECTION')
        ).toBe(true);
        expect(mockRegisteredHandlers.has('DB_CANCEL_OPERATION')).toBe(true);
        expect(mockRegisteredHandlers.has('DB_RECOVER_LEGACY_PLAYLISTS')).toBe(
            true
        );
    });

    it('rejects a standalone category import for another instance before dispatch', async () => {
        await expect(
            getHandler('DB_READ_STANDALONE_CATEGORY_SELECTION')(
                createIpcEvent(),
                playlistId,
                'live',
                'other-instance'
            )
        ).rejects.toThrow('No verified connected category import owner');
        expect(mockWorkerRequest).not.toHaveBeenCalled();
    });

    it.each(workerIpcContractCases)(
        '$operation builds the expected worker request payload',
        async ({ operation, args, payload, forwardsEvents }) => {
            const ipcEvent = createIpcEvent();
            const handler = getHandler(operation);

            await handler(ipcEvent, ...args);

            if (operation === 'DB_SEARCH_EPG_PROGRAMS') {
                expect(mockWorkerRequest).toHaveBeenLastCalledWith(
                    operation,
                    payload,
                    { epgDatabasePath }
                );
            } else if (forwardsEvents) {
                expect(mockWorkerRequest).toHaveBeenLastCalledWith(
                    operation,
                    payload,
                    { onEvent: expect.any(Function) }
                );
            } else {
                expect(mockWorkerRequest).toHaveBeenLastCalledWith(
                    operation,
                    payload
                );
            }
        }
    );

    it('waits for the migrated schema before dispatching to the worker', async () => {
        // The renderer loads BEFORE `initDatabase()` in main.ts, and the
        // worker opens the database file without running any migration. So a
        // query issued during startup on an upgraded install could reach a
        // schema whose newly added columns do not exist yet, and SQLite would
        // reject it with "no such column" — emptying dashboard activity until
        // the next reload. `getDatabase()` resolves the shared init promise.
        let schemaReady = false;
        mockGetDatabase.mockImplementation(async () => {
            schemaReady = true;
            return {};
        });
        mockWorkerRequest.mockImplementation(async () => {
            expect(schemaReady).toBe(true);
            return { success: true };
        });

        await getHandler('DB_GET_RECENTLY_VIEWED')(createIpcEvent());

        expect(mockGetDatabase).toHaveBeenCalled();
        expect(mockWorkerRequest).toHaveBeenCalled();
    });

    it('never reaches the worker when the schema cannot be prepared', async () => {
        // Failing here rather than querying an unmigrated database: the query
        // would fail anyway, but with an error naming a missing column instead
        // of the real cause.
        mockGetDatabase.mockRejectedValue(new Error('disk full'));

        await expect(
            getHandler('DB_GET_RECENTLY_VIEWED')(createIpcEvent())
        ).rejects.toThrow('disk full');
        expect(mockWorkerRequest).not.toHaveBeenCalled();
    });

    it('covers every worker operation in the payload contract cases', () => {
        expect(
            new Set(workerIpcContractCases.map(({ operation }) => operation))
        ).toEqual(new Set(rendererOperations));
    });

    it('forwards request-scoped worker events only while the renderer exists', async () => {
        const ipcEvent = createIpcEvent();
        const workerEvent: DbOperationEvent = {
            operationId,
            operation: 'save-content',
            status: 'progress',
            current: 5,
            total: 10,
        };

        await getHandler('DB_SAVE_CONTENT')(
            ipcEvent,
            playlistId,
            streams,
            'movie',
            operationId
        );

        const options = getLastWorkerRequestCall()[2] as {
            onEvent: (event: DbOperationEvent) => void;
        };

        options.onEvent(workerEvent);

        expect(ipcEvent.sender.send).toHaveBeenCalledWith(
            'DB_OPERATION_EVENT',
            workerEvent
        );

        ipcEvent.sender.send.mockClear();
        ipcEvent.sender.isDestroyed.mockReturnValue(true);

        options.onEvent(workerEvent);

        expect(ipcEvent.sender.send).not.toHaveBeenCalled();
    });

    it('routes DB cancellation through the worker client cancel channel', async () => {
        const result = await getHandler('DB_CANCEL_OPERATION')(
            createIpcEvent(),
            operationId
        );

        expect(mockWorkerCancel).toHaveBeenCalledWith(operationId);
        expect(result).toEqual({ success: true });
    });

    it.each([
        ['DB_DELETE_PLAYLIST', [playlistId, operationId]],
        ['DB_DELETE_ALL_PLAYLISTS', [operationId]],
        ['DB_DELETE_XTREAM_CONTENT', [playlistId, operationId]],
        ['DB_RESTORE_XTREAM_USER_DATA', [playlistId, [], [], operationId]],
        ['DB_SAVE_CONTENT', [playlistId, streams, 'movie', operationId]],
    ])(
        '%s logs a failed worker request under the Database scope and rethrows',
        async (channel, args) => {
            const consoleError = jest
                .spyOn(console, 'error')
                .mockImplementation(() => undefined);
            mockWorkerRequest.mockRejectedValue(new Error('worker broke'));
            try {
                await expect(
                    getHandler(channel)(createIpcEvent(), ...args)
                ).rejects.toThrow('worker broke');
                expect(consoleError).toHaveBeenCalledWith(
                    '[Database]',
                    `Error handling ${channel}:`,
                    expect.objectContaining({ message: 'worker broke' })
                );
            } finally {
                consoleError.mockRestore();
            }
        }
    );

    it('logs a failed cancellation under the Database scope and rethrows', async () => {
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        mockWorkerCancel.mockRejectedValue(new Error('cancel broke'));
        try {
            await expect(
                getHandler('DB_CANCEL_OPERATION')(createIpcEvent(), operationId)
            ).rejects.toThrow('cancel broke');
            expect(consoleError).toHaveBeenCalledWith(
                '[Database]',
                'Error handling DB_CANCEL_OPERATION:',
                expect.objectContaining({ message: 'cancel broke' })
            );
        } finally {
            consoleError.mockRestore();
        }
    });
});

import { app, ipcMain } from 'electron';
import {
    SOURCE_SYNC_LIBRARIES,
    SOURCE_SYNC_LIBRARY,
} from '@iptvnator/shared/interfaces/ipc-commands';
import type { SourceLibraryChange } from '@iptvnator/shared/interfaces';
import {
    readSourceServerConfig,
    removeLibrary,
    saveSourceServerConfig,
    sourceServerToken,
    storedLibraries,
} from '../services/source-server-config';
import { registerLibraryEvents } from './source-library.events';
import { SourceServerTransport } from './source-server-transport';

jest.mock('electron', () => ({
    app: { relaunch: jest.fn(), exit: jest.fn() },
    ipcMain: { on: jest.fn(), handle: jest.fn() },
}));
jest.mock('../services/source-server-config', () => ({
    readSourceServerConfig: jest.fn(),
    removeLibrary: jest.fn(),
    saveSourceServerConfig: jest.fn(),
    storedLibraries: jest.fn(),
    sourceServerToken: jest.fn(() => 'synthetic'),
    sourceLibraryRevision: () => 1,
    hasSessionToken: () => false,
}));
jest.mock('../services/hosted-server-session', () => ({
    getHostedServerAccessCode: () => null,
}));

describe('desktop library management', () => {
    const saved = {
        apiUrl: 'https://studio.test/api',
        instanceId: 'studio',
        encryptedToken: 'synthetic-encrypted',
        name: 'Studio',
    };
    const previous = { apiUrl: saved.apiUrl, instanceId: saved.instanceId };
    const request = jest.fn();
    const prepare = jest.fn();

    function change(action: SourceLibraryChange['action']) {
        const [, invoke] = (ipcMain.handle as jest.Mock).mock.calls.find(
            ([channel]) => channel === SOURCE_SYNC_LIBRARY
        );
        return invoke({}, { action, previous, apiUrl: saved.apiUrl });
    }

    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(storedLibraries).mockReturnValue([saved]);
        jest.mocked(readSourceServerConfig).mockReturnValue(null);
        request
            .mockReset()
            .mockResolvedValueOnce({
                status: 200,
                body: {
                    service: 'iptvnator',
                    storage: 'server',
                    apiVersion: 1,
                    instanceId: saved.instanceId,
                    capabilities: ['sources-v1'],
                },
            })
            .mockResolvedValueOnce({ status: 200, body: { entries: [] } });
        registerLibraryEvents(
            request,
            prepare,
            new SourceServerTransport(request)
        );
    });

    it('only exposes display metadata and handles unreadable records', () => {
        const [, list] = (ipcMain.on as jest.Mock).mock.calls.find(
            ([channel]) => channel === SOURCE_SYNC_LIBRARIES
        );
        const event = { returnValue: null };
        list(event);
        expect(event.returnValue).toEqual([
            { ...previous, name: saved.name, hasToken: true },
        ]);
        jest.mocked(storedLibraries).mockImplementationOnce(() => {
            throw new Error('unreadable');
        });
        list(event);
        expect(event.returnValue).toEqual([]);
        expect(sourceServerToken).not.toHaveBeenCalled();
    });

    it('inspects the inventory without activating a saved connection', async () => {
        await expect(change('inspect')).resolves.toBe(0);
        expect(request.mock.calls[0].slice(0, 3)).toEqual([
            saved.apiUrl,
            '',
            { operation: 'instance' },
        ]);
        expect(request.mock.calls[1].slice(0, 4)).toEqual([
            saved.apiUrl,
            'synthetic',
            { operation: 'list' },
            saved.instanceId,
        ]);
        expect(saveSourceServerConfig).not.toHaveBeenCalled();
        expect(prepare).not.toHaveBeenCalled();
    });

    it.each(['save', 'select'] as const)(
        'only restarts when activating a different library (%s)',
        async (action) => {
            await expect(change(action)).resolves.toBe(0);
            expect(saveSourceServerConfig).toHaveBeenCalledWith(
                expect.objectContaining({ ...previous, name: saved.name }),
                'synthetic',
                saved,
                action === 'select'
            );
            expect(prepare).toHaveBeenCalledTimes(action === 'select' ? 1 : 0);
            expect(app.relaunch).toHaveBeenCalledTimes(
                action === 'select' ? 1 : 0
            );
        }
    );

    it.each([true, false])(
        'removes the device record without contacting the server (active %s)',
        async (active) => {
            if (active)
                jest.mocked(readSourceServerConfig).mockReturnValue(saved);
            await expect(change('remove')).resolves.toBeNull();
            expect(removeLibrary).toHaveBeenCalledWith(saved);
            expect(request).not.toHaveBeenCalled();
            expect(app.relaunch).toHaveBeenCalledTimes(active ? 1 : 0);
            expect(app.exit).toHaveBeenCalledTimes(active ? 1 : 0);
        }
    );
});

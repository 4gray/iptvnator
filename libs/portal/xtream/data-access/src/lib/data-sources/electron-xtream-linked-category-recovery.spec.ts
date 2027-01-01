import { TestBed } from '@angular/core/testing';
import { CategorySelectionService } from '@iptvnator/services/category-selection';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import { requestSourceServer } from '@iptvnator/services/source-sync';
import type { CategorySelectionSnapshot } from '@iptvnator/shared/interfaces/category-selection';
import {
    credentials,
    setupElectronXtreamDataSource,
} from './electron-xtream-data-source.test-helpers';

jest.mock('@iptvnator/services/source-sync/connection', () => ({
    ...jest.requireActual('@iptvnator/services/source-sync/connection'),
    sourceConnection: jest.fn(),
}));
jest.mock('@iptvnator/services/source-sync', () => ({
    ...jest.requireActual('@iptvnator/services/source-sync'),
    requestSourceServer: jest.fn(),
}));
const id = 'synthetic';
const category = {
    id: 1,
    name: 'Synthetic',
    playlist_id: id,
    type: 'live' as const,
    xtream_id: 7,
    hidden: false,
    locked: false,
    rawCategoryId: null,
};
const local = { ...credentials, id, name: 'Synthetic', type: 'xtream' };
const server = { ...credentials, id, title: 'Synthetic', kind: 'xtream' };
const snapshot: CategorySelectionSnapshot = {
    version: 1,
    address: {
        instanceId: 'fixture',
        sourceId: id,
        sourceIncarnation: 'fixture-source',
        provider: 'xtream',
        section: 'live',
        scope: 'shared',
    },
    baseline: { revision: 1, defaultEnabled: true, choices: [] },
    overrides: null,
    etag: '"fixture-category"',
};
const success = { status: 200, etag: '"fixture-source"', body: server };
describe('desktop old category raw-identity recovery', () => {
    const client = {
        mayRequireSelection: jest.fn(() => true),
        read: jest.fn(),
    };
    beforeEach(() => {
        jest.clearAllMocks();
        (sourceConnection as jest.Mock).mockReturnValue({
            instanceId: 'fixture',
            apiUrl: 'https://synthetic.invalid/api',
        });
        (requestSourceServer as jest.Mock).mockResolvedValue(success);
        client.read.mockResolvedValue(snapshot);
        TestBed.configureTestingModule({
            providers: [
                { provide: CategorySelectionService, useValue: client },
            ],
        });
    });
    function build() {
        const harness = setupElectronXtreamDataSource();
        harness.dbService.getAllXtreamCategories
            .mockResolvedValueOnce([category])
            .mockResolvedValue([{ ...category, rawCategoryId: '007' }]);
        harness.dbService.getPlaylistById.mockResolvedValue(local);
        harness.apiService.getCategories.mockResolvedValue([
            { category_id: '007', category_name: 'Synthetic' },
        ]);
        return harness;
    }
    it('fetches provider raw ID only for verified server account and unchanged source revision; keeps local row ID', async () => {
        const harness = build();
        expect(await harness.dataSource.getAllCategories(id, 'live')).toEqual([
            { ...category, rawCategoryId: '007' },
        ]);
        expect(harness.dbService.saveXtreamCategories).not.toHaveBeenCalled();
        expect(harness.dbService.recoverXtreamCategoryIds).toHaveBeenCalledWith(
            id,
            [{ category_id: '007', category_name: 'Synthetic' }],
            'live',
            'fixture'
        );
        expect(requestSourceServer).toHaveBeenCalledTimes(2);
    });
    it('fetches exact current inventory for explicit standalone import even with an empty linked cache, without writing it', async () => {
        const harness = build();
        harness.dbService.getAllXtreamCategories
            .mockReset()
            .mockResolvedValue([]);
        expect(
            await harness.dataSource.getAllCategories(id, 'live', true)
        ).toEqual([
            {
                ...category,
                id: -1,
                rawCategoryId: '007',
            },
        ]);
        expect(
            harness.dbService.recoverXtreamCategoryIds
        ).not.toHaveBeenCalled();
        expect(requestSourceServer).toHaveBeenCalledTimes(2);
    });

    it.each(['7x', '7.0', ' 7', '-7', '9007199254740992'])(
        'refuses lossy fresh category identity %s before standalone review',
        async (raw) => {
            const harness = build();
            harness.apiService.getCategories.mockResolvedValue([
                { category_id: raw, category_name: 'Synthetic' },
            ]);
            await expect(
                harness.dataSource.getAllCategories(id, 'live', true)
            ).rejects.toThrow('Provider category identity is unavailable');
            expect(
                harness.dbService.recoverXtreamCategoryIds
            ).not.toHaveBeenCalled();
        }
    );

    it('respects the account gate before any recovery fetch on a cached read', async () => {
        const harness = build();
        harness.dbService.getXtreamImportStatus.mockResolvedValue('completed');
        await expect(
            harness.dataSource.getCategories(id, credentials, 'live', {
                beforeRemote: async () => {
                    throw new Error('Synthetic gate closed');
                },
            })
        ).rejects.toThrow('Synthetic gate closed');
        expect(harness.apiService.getCategories).not.toHaveBeenCalled();
        expect(
            harness.dbService.recoverXtreamCategoryIds
        ).not.toHaveBeenCalled();
    });

    it('accepts the store API credentials while verifying the full stored playback settings', async () => {
        const { dbService, dataSource } = build();
        const playback = {
            origin: 'https://player.example.test',
            referrer: 'https://player.example.test/view',
            userAgent: '  Synthetic client  ',
        };
        dbService.getXtreamImportStatus.mockResolvedValue('completed');
        dbService.getPlaylistById.mockResolvedValue({ ...local, ...playback });
        dbService.getXtreamCategories.mockResolvedValue([category]);
        (requestSourceServer as jest.Mock).mockResolvedValue({
            ...success,
            body: { ...server, ...playback },
        });
        await dataSource.getCategories(
            id,
            { ...credentials, userAgent: 'Synthetic client' },
            'live'
        );
        expect(dbService.recoverXtreamCategoryIds).toHaveBeenCalledTimes(1);
    });

    it.each(['serverUrl', 'username', 'password', 'userAgent'])(
        'rejects a changed store %s before recovering from the provider',
        async (field) => {
            const { dataSource, dbService, apiService } = build();
            dbService.getXtreamImportStatus.mockResolvedValue('completed');
            await expect(
                dataSource.getCategories(
                    id,
                    { ...credentials, [field]: 'changed' },
                    'live'
                )
            ).rejects.toThrow('account changed');
            expect(apiService.getCategories).not.toHaveBeenCalled();
        }
    );

    it('still rejects different playback headers on the linked server', async () => {
        const { dataSource, dbService, apiService } = build();
        dbService.getXtreamImportStatus.mockResolvedValue('completed');
        dbService.getPlaylistById.mockResolvedValue({
            ...local,
            origin: 'https://player.example.test',
        });
        await expect(
            dataSource.getCategories(id, credentials, 'live')
        ).rejects.toThrow('could not be verified');
        expect(apiService.getCategories).not.toHaveBeenCalled();
    });

    it('does not contact the server or provider for a known ambiguous category', async () => {
        const { dataSource, dbService, apiService } = build();
        const ambiguous = { ...category, rawCategoryId: '' };
        dbService.getAllXtreamCategories
            .mockReset()
            .mockResolvedValue([ambiguous]);
        expect(await dataSource.getAllCategories(id, 'live')).toEqual([
            ambiguous,
        ]);
        expect(client.read).not.toHaveBeenCalled();
        expect(apiService.getCategories).not.toHaveBeenCalled();
        expect(dbService.recoverXtreamCategoryIds).not.toHaveBeenCalled();
    });

    it('never applies an aborted category metadata response', async () => {
        const harness = build();
        harness.dbService.getXtreamImportStatus.mockResolvedValue('completed');
        const controller = new AbortController();
        harness.apiService.getCategories.mockImplementation(async () => {
            controller.abort();
            return [{ category_id: '007', category_name: 'Synthetic' }];
        });
        await expect(
            harness.dataSource.getCategories(id, credentials, 'live', {
                signal: controller.signal,
                sessionId: 'fixture-session',
            })
        ).rejects.toThrow();
        expect(
            harness.dbService.recoverXtreamCategoryIds
        ).not.toHaveBeenCalled();
    });

    it('refuses different server account before requesting provider data', async () => {
        const harness = build();
        (requestSourceServer as jest.Mock).mockResolvedValue({
            ...success,
            body: { ...server, password: 'other-fixture' },
        });
        await expect(
            harness.dataSource.getAllCategories(id, 'live')
        ).rejects.toThrow('could not be verified');
        expect(harness.apiService.getCategories).not.toHaveBeenCalled();
        expect(
            harness.dbService.recoverXtreamCategoryIds
        ).not.toHaveBeenCalled();
    });
    it('discards late provider response when server source revision changes', async () => {
        const harness = build();
        (requestSourceServer as jest.Mock)
            .mockResolvedValueOnce(success)
            .mockResolvedValueOnce({ ...success, etag: '"changed-source"' });
        await expect(
            harness.dataSource.getAllCategories(id, 'live')
        ).rejects.toThrow('source changed');
        expect(
            harness.dbService.recoverXtreamCategoryIds
        ).not.toHaveBeenCalled();
    });
    it('discards provider response after the selected owner connection changes even with the same account', async () => {
        const harness = build();
        harness.apiService.getCategories.mockImplementation(async () => {
            (sourceConnection as jest.Mock).mockReturnValue({
                instanceId: 'fixture',
                apiUrl: 'https://replacement.synthetic.invalid/api',
            });
            return [{ category_id: '007', category_name: 'Synthetic' }];
        });
        await expect(
            harness.dataSource.getAllCategories(id, 'live')
        ).rejects.toThrow('source changed');
        expect(
            harness.dbService.recoverXtreamCategoryIds
        ).not.toHaveBeenCalled();
    });
});

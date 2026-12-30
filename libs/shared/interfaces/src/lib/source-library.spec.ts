import { libraryTarget, verifyLibrary } from './source-library';
import { SOURCE_SYNC_CAPABILITY } from './source-sync.interface';
import {
    XTREAM_CATALOGUE_CAPABILITY,
    XTREAM_CATALOGUE_WARM_ARTWORK_CAPABILITY,
} from './xtream-catalogue.contract';

const saved = { apiUrl: 'https://studio.test/api', instanceId: 'studio' };
const edit = { action: 'save', apiUrl: saved.apiUrl, previous: saved } as const;
const info = {
    service: 'iptvnator',
    storage: 'server',
    apiVersion: 1,
    instanceId: saved.instanceId,
    capabilities: [SOURCE_SYNC_CAPABILITY],
};
const inventory = {
    entries: ['m3u-url', 'm3u-text', 'stalker', 'xtream'].map((kind) => ({
        revision: '1',
        source: { kind, title: 'Sample', id: kind },
    })),
};

describe('library selection and verification', () => {
    it('targets only the original record and refuses duplicate addresses', () => {
        const other = { apiUrl: 'https://other.test/api', instanceId: 'other' };
        expect(libraryTarget([saved, other], edit)).toBe(saved);
        expect(
            libraryTarget([], { action: 'save', apiUrl: saved.apiUrl })
        ).toBeUndefined();
        expect(() =>
            libraryTarget([saved, other], { ...edit, apiUrl: other.apiUrl })
        ).toThrow('DUPLICATE');
        expect(() =>
            libraryTarget([saved], { ...edit, name: 'x'.repeat(121) })
        ).toThrow('REQUEST_FAILED');
        expect(() => libraryTarget([other], edit)).toThrow(
            'SAVED_INSTANCE_CHANGED'
        );
        for (const action of ['inspect', 'remove'] as const) {
            expect(() =>
                libraryTarget([saved], { action, apiUrl: saved.apiUrl })
            ).toThrow('SAVED_INSTANCE_CHANGED');
            expect(() =>
                libraryTarget([saved], {
                    ...edit,
                    action,
                    apiUrl: other.apiUrl,
                })
            ).toThrow('SAVED_INSTANCE_CHANGED');
        }
    });

    it('probes anonymously before reusing a credential and counts each source definition once', async () => {
        const read = vi.fn(() => 'synthetic');
        const request = vi
            .fn()
            .mockResolvedValueOnce({ status: 200, body: info })
            .mockResolvedValueOnce({ status: 200, body: inventory });
        await expect(verifyLibrary(edit, read, request)).resolves.toEqual({
            connection: saved,
            token: 'synthetic',
            count: 4,
        });
        expect(request.mock.calls).toEqual([[], [saved, 'synthetic']]);
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('does not reuse credentials when artwork is advertised without source sync', async () => {
        const read = vi.fn();
        const capabilities = [
            XTREAM_CATALOGUE_CAPABILITY,
            XTREAM_CATALOGUE_WARM_ARTWORK_CAPABILITY,
        ];
        const request = vi.fn().mockResolvedValue({
            status: 200,
            body: { ...info, capabilities },
        });
        await expect(verifyLibrary(edit, read, request)).rejects.toThrow(
            'INCOMPATIBLE'
        );
        expect(read).not.toHaveBeenCalled();
        expect(request).toHaveBeenCalledTimes(1);
    });

    it('requires an explicit new credential for a replacement at the same address', async () => {
        const read = vi.fn();
        const replacement = { ...info, instanceId: 'other' };
        const request = vi
            .fn()
            .mockResolvedValue({ status: 200, body: replacement });
        await expect(verifyLibrary(edit, read, request)).rejects.toThrow(
            'SAVED_INSTANCE_CHANGED'
        );
        expect(request).toHaveBeenCalledTimes(1);
        request
            .mockResolvedValueOnce({ status: 200, body: replacement })
            .mockResolvedValueOnce({ status: 200, body: { entries: [] } });
        await expect(
            verifyLibrary({ ...edit, token: 'fresh' }, read, request)
        ).resolves.toMatchObject({ count: 0 });
        expect(request).toHaveBeenLastCalledWith(
            { ...saved, instanceId: 'other' },
            'fresh'
        );
        expect(read).not.toHaveBeenCalled();
    });

    it('does not transfer the saved token to an edited address', async () => {
        const read = vi.fn();
        const apiUrl = 'https://different.test/api';
        const request = vi
            .fn()
            .mockResolvedValueOnce({ status: 200, body: info })
            .mockResolvedValueOnce({ status: 403 });
        await expect(
            verifyLibrary({ ...edit, apiUrl }, read, request)
        ).rejects.toThrow('LOCKED');
        expect(request).toHaveBeenLastCalledWith({ ...saved, apiUrl }, '');
        expect(read).not.toHaveBeenCalled();
    });

    it.each([
        [401, 'LOCKED'],
        [409, 'SAVED_INSTANCE_CHANGED'],
        [503, 'CONNECTION_FAILED'],
    ] as const)('stops at a failed probe (%i)', async (status, message) => {
        const read = vi.fn();
        const request = vi.fn().mockResolvedValue({ status });
        await expect(verifyLibrary(edit, read, request)).rejects.toThrow(
            message
        );
        expect(request).toHaveBeenCalledTimes(1);
        expect(read).not.toHaveBeenCalled();
    });

    it('rejects invalid credentials or incompatible discovery without reading saved credentials', async () => {
        const read = vi.fn();
        const request = vi.fn();
        await expect(
            verifyLibrary({ ...edit, token: 'x'.repeat(8193) }, read, request)
        ).rejects.toThrow('LOCKED');
        expect(request).not.toHaveBeenCalled();
        request.mockResolvedValue({
            status: 200,
            body: { ...info, capabilities: [] },
        });
        await expect(verifyLibrary(edit, read, request)).rejects.toThrow(
            'INCOMPATIBLE'
        );
        expect(read).not.toHaveBeenCalled();
    });

    it.each([
        {},
        { entries: [{ revision: '' }] },
        {
            entries: [
                {
                    ...inventory.entries[0],
                    source: { id: 'id', title: 'Demo', kind: 'unknown' },
                },
            ],
        },
    ])('refuses malformed inventories before selection (%j)', async (body) => {
        const request = vi
            .fn()
            .mockResolvedValueOnce({ status: 200, body: info })
            .mockResolvedValueOnce({ status: 200, body });
        await expect(verifyLibrary(edit, () => '', request)).rejects.toThrow(
            'INCOMPATIBLE'
        );
    });
});

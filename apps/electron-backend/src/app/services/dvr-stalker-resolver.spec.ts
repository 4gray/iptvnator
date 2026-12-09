const mockRequestWithValidatedRedirects = jest.fn();

jest.mock('../util/validated-axios', () => ({
    requestWithValidatedRedirects: (...args: unknown[]) =>
        mockRequestWithValidatedRedirects(...args),
}));

import {
    DVR_ERROR_CODES,
    STALKER_MAG_USER_AGENT,
} from '@iptvnator/shared/interfaces';
import type { DatabaseInstance } from '../database/connection';
import { resolveStalkerDvrStream } from './dvr-stalker-resolver';

function mockDbWithRow(row: Record<string, unknown> | undefined): DatabaseInstance {
    const limit = jest.fn().mockResolvedValue(row ? [row] : []);
    return {
        select: jest.fn(() => ({
            from: jest.fn(() => ({
                where: jest.fn(() => ({ limit })),
            })),
        })),
    } as unknown as DatabaseInstance;
}

describe('dvr-stalker-resolver', () => {
    beforeEach(() => {
        mockRequestWithValidatedRedirects.mockReset();
    });

    it('bypasses portal auth for external static cmd URLs when tmp_link and load_balancing are disabled', async () => {
        const db = mockDbWithRow({
            id: 'pl-stalker',
            name: 'Synthetic Stalker',
            type: 'stalker',
            portalUrl: 'https://portal.example.test/stalker_portal/server/load.php',
            macAddress: '00:1A:79:AA:BB:CC',
            payload: JSON.stringify({ isFullStalkerPortal: true }),
        });

        const resolved = await resolveStalkerDvrStream(db, {
            sourceType: 'stalker',
            playlistId: 'pl-stalker',
            cmd: 'ffmpeg https://cdn.other.example/live/ch1.ts',
            useHttpTmpLink: 0,
            useLoadBalancing: 0,
        });

        expect(mockRequestWithValidatedRedirects).not.toHaveBeenCalled();
        expect(resolved.streamUrl).toBe('https://cdn.other.example/live/ch1.ts');
        expect(resolved.headers['User-Agent']).toBe('KSPlayer');
        expect(resolved.headers['Cookie']).toBeUndefined();
    });

    it('runs full handshake -> get_profile -> status 2 do_auth -> create_link and strips ffmpeg prefix', async () => {
        const db = mockDbWithRow({
            id: 'pl-stalker',
            name: 'Synthetic Stalker',
            type: 'stalker',
            portalUrl: 'https://portal.example.test/stalker_portal/server/load.php',
            macAddress: '00:1A:79:11:22:33',
            username: 'portal_user',
            password: 'portal_password',
            payload: JSON.stringify({
                isFullStalkerPortal: true,
                stalkerSerialNumber: 'SN999888',
                stalkerDeviceId1: 'DEV1',
                stalkerDeviceId2: 'DEV2',
            }),
        });

        mockRequestWithValidatedRedirects
            .mockResolvedValueOnce({
                status: 200,
                data: { js: { token: 'tok-abc', random: 'rand-1', not_valid: 0 } },
                finalUrl: 'https://portal.example.test/stalker_portal/server/load.php',
            })
            .mockResolvedValueOnce({
                status: 200,
                data: { js: { status: 2 } },
                finalUrl: 'https://portal.example.test/stalker_portal/server/load.php',
            })
            .mockResolvedValueOnce({
                status: 200,
                data: { js: true },
                finalUrl: 'https://portal.example.test/stalker_portal/server/load.php',
            })
            .mockResolvedValueOnce({
                status: 200,
                data: { js: { status: 0 } },
                finalUrl: 'https://portal.example.test/stalker_portal/server/load.php',
            })
            .mockResolvedValueOnce({
                status: 200,
                data: {
                    js: {
                        cmd: 'ffmpeg https://portal.example.test:8080/live/stream?token=short-lived',
                    },
                },
                finalUrl: 'https://portal.example.test/stalker_portal/server/load.php',
            });

        const resolved = await resolveStalkerDvrStream(db, {
            sourceType: 'stalker',
            playlistId: 'pl-stalker',
            cmd: 'ffrt http://localhost/ch/1',
            useHttpTmpLink: 1,
        });

        expect(mockRequestWithValidatedRedirects).toHaveBeenCalledTimes(5);
        expect(mockRequestWithValidatedRedirects.mock.calls[0][0]).toContain(
            'action=handshake'
        );
        expect(mockRequestWithValidatedRedirects.mock.calls[1][0]).toContain(
            'action=get_profile'
        );
        expect(mockRequestWithValidatedRedirects.mock.calls[2][0]).toContain(
            'action=do_auth'
        );
        expect(mockRequestWithValidatedRedirects.mock.calls[3][0]).toContain(
            'auth_second_step=1'
        );
        expect(mockRequestWithValidatedRedirects.mock.calls[4][0]).toContain(
            'action=create_link'
        );

        expect(resolved.streamUrl).toBe(
            'https://portal.example.test:8080/live/stream?token=short-lived'
        );
        expect(resolved.headers['User-Agent']).toBe(STALKER_MAG_USER_AGENT);
        expect(resolved.headers['Authorization']).toBe('Bearer tok-abc');
        expect(resolved.headers['Cookie']).toContain('mac=00:1A:79:11:22:33');
    });

    it('throws DVR_PLAYLIST_NOT_FOUND when Stalker playlist is missing', async () => {
        const db = mockDbWithRow(undefined);

        await expect(
            resolveStalkerDvrStream(db, {
                sourceType: 'stalker',
                playlistId: 'missing',
                cmd: 'ffrt http://localhost/ch/1',
            })
        ).rejects.toMatchObject({
            code: DVR_ERROR_CODES.PLAYLIST_NOT_FOUND,
        });
    });
});

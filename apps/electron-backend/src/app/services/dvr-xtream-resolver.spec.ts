import {
    DVR_ERROR_CODES,
    XTREAM_CLIENT_USER_AGENT,
} from '@iptvnator/shared/interfaces';
import type { DatabaseInstance } from '../database/connection';
import { resolveXtreamDvrStream } from './dvr-xtream-resolver';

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

describe('dvr-xtream-resolver', () => {
    it('resolves primary .m3u8 and fallback .ts URLs in memory for streamFormat auto', async () => {
        const db = mockDbWithRow({
            id: 'pl-xtream',
            name: 'Synthetic Xtream',
            type: 'xtream',
            serverUrl: 'https://panel.example.test/player_api.php',
            username: 'demo_user',
            password: 'demo_password',
            userAgent: null,
            origin: 'https://origin.example.test',
            referrer: 'https://ref.example.test/',
            payload: JSON.stringify({
                _id: 'pl-xtream',
                title: 'Synthetic Xtream',
            }),
        });

        const resolved = await resolveXtreamDvrStream(
            db,
            {
                sourceType: 'xtream',
                playlistId: 'pl-xtream',
                xtreamId: 42,
                streamFormat: 'auto',
            },
            { 'User-Agent': 'CustomUA/1.0' }
        );

        expect(resolved.streamUrl).toBe(
            'https://panel.example.test/live/demo_user/demo_password/42.m3u8'
        );
        expect(resolved.fallbackStreamUrl).toBe(
            'https://panel.example.test/live/demo_user/demo_password/42.ts'
        );
        expect(resolved.headers).toEqual({
            'User-Agent': 'CustomUA/1.0',
            Origin: 'https://origin.example.test',
            Referer: 'https://ref.example.test/',
        });
    });

    it('falls back to XTREAM_CLIENT_USER_AGENT when no UA is configured', async () => {
        const db = mockDbWithRow({
            id: 'pl-xtream',
            name: 'Synthetic Xtream',
            type: 'xtream',
            serverUrl: 'http://192.168.1.50:8080',
            username: 'u1',
            password: 'p1',
            payload: null,
        });

        const resolved = await resolveXtreamDvrStream(db, {
            sourceType: 'xtream',
            playlistId: 'pl-xtream',
            xtreamId: 99,
            streamFormat: 'ts',
        });

        expect(resolved.streamUrl).toBe(
            'http://192.168.1.50:8080/live/u1/p1/99.ts'
        );
        expect(resolved.fallbackStreamUrl).toBeUndefined();
        expect(resolved.headers['User-Agent']).toBe(XTREAM_CLIENT_USER_AGENT);
    });

    it('throws DVR_PLAYLIST_NOT_FOUND when playlist row is missing', async () => {
        const db = mockDbWithRow(undefined);

        await expect(
            resolveXtreamDvrStream(db, {
                sourceType: 'xtream',
                playlistId: 'deleted-pl',
                xtreamId: 1,
                streamFormat: 'ts',
            })
        ).rejects.toMatchObject({
            code: DVR_ERROR_CODES.PLAYLIST_NOT_FOUND,
        });
    });
});

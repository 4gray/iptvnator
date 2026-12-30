import { vi } from 'vitest';
import { resolveStalkerEpisodeCommand } from './stalker-episode-command';

describe('resolveStalkerEpisodeCommand', () => {
    const episode = {
        custom_sid: 'vod-series',
        vodEpisode: { movieId: '4', seasonId: '2', episodeId: '8' },
    };
    const file = {
        is_file: 1,
        file_type: 'video',
        id: '32',
        protocol: 'custom',
        cmd: 'https://media.example.test/32',
    };

    it('uses the episode command without listing files', async () => {
        const request = vi.fn();
        const originalCmd = '/media/file_16.mpg';
        await expect(
            resolveStalkerEpisodeCommand({ ...episode, originalCmd }, request)
        ).resolves.toBe(originalCmd);
        expect(request).not.toHaveBeenCalled();
    });

    it('uses the matching video file ID from a bare array', async () => {
        const request = vi.fn(async () => ({
            js: [{ ...file, id: '48', series_id: '9' }, file],
        }));
        await expect(
            resolveStalkerEpisodeCommand(episode, request)
        ).resolves.toBe('/media/file_32.mpg');
        expect(request).toHaveBeenCalledWith({
            action: 'get_ordered_list',
            type: 'vod',
            movie_id: '4',
            season_id: '2',
            episode_id: '8',
            p: '1',
        });
    });

    it.each([
        { js: { error: 'unavailable', data: [file] } },
        { js: { data: file } },
        { js: { data: [] } },
    ])('rejects unusable file lists', async (response) => {
        await expect(
            resolveStalkerEpisodeCommand(episode, async () => response)
        ).rejects.toThrow('nothing_to_play');
    });
});

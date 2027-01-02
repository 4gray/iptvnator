import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { probePlayback } from './vod-source-probe.util';

const playback = (
    over: Partial<ResolvedPortalPlayback> = {}
): ResolvedPortalPlayback => ({
    streamUrl: 'https://stream.example.test/7.mkv',
    title: 'Fixture movie',
    ...over,
});

describe('probePlayback', () => {
    const probe = jest.fn();

    beforeEach(() =>
        probe.mockReset().mockResolvedValue({ status: 'fail', httpStatus: 403 })
    );

    it('asks the way the playlist plays, whichever field states it', async () => {
        await probePlayback({ probe }, playback({ userAgent: 'Panel' }));
        await probePlayback(
            { probe },
            playback({
                headers: {
                    'User-Agent': 'Box',
                    Referer: 'https://portal.example.test/',
                },
            })
        );

        expect(probe.mock.calls.map(([, , headers]) => headers)).toEqual([
            { userAgent: 'Panel', referer: undefined, origin: undefined },
            {
                userAgent: 'Box',
                referer: 'https://portal.example.test/',
                origin: undefined,
            },
        ]);
    });

    it('believes a refusal unless playback sends a cookie the probe cannot', async () => {
        await expect(
            probePlayback({ probe }, playback())
        ).resolves.toMatchObject({ status: 'fail' });
        await expect(
            probePlayback(
                { probe },
                playback({ headers: { Cookie: 'synthetic' } })
            )
        ).resolves.toEqual({ status: 'unknown' });
    });
});

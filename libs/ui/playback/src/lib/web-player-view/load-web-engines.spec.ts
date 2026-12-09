import { fileURLToPath } from 'node:url';
import { VideoPlayer } from '@iptvnator/shared/interfaces';

const loadArtPlayer = jest.fn(() => ({ engine: VideoPlayer.ArtPlayer }));
const loadHtml5Player = jest.fn(() => ({ engine: VideoPlayer.Html5Player }));
const loadVideoJs = jest.fn(() => ({ engine: VideoPlayer.VideoJs }));

jest.unstable_mockModule(
    fileURLToPath(
        new URL('../art-player/art-player.component.ts', import.meta.url)
    ),
    loadArtPlayer
);
jest.unstable_mockModule(
    fileURLToPath(
        new URL(
            '../html-video-player/html-video-player.component.ts',
            import.meta.url
        )
    ),
    loadHtml5Player
);
jest.unstable_mockModule(
    fileURLToPath(
        new URL('../vjs-player/vjs-player.component.ts', import.meta.url)
    ),
    loadVideoJs
);

it('loads the selected web engine independently and warms all engines on request', async () => {
    const { loadWebPlaybackEngine, loadWebPlaybackEngines } =
        await import('./load-web-engines');

    expect(loadWebPlaybackEngine(VideoPlayer.MPV)).toBeUndefined();
    expect(loadArtPlayer).not.toHaveBeenCalled();
    expect(loadHtml5Player).not.toHaveBeenCalled();
    expect(loadVideoJs).not.toHaveBeenCalled();

    await expect(
        loadWebPlaybackEngine(VideoPlayer.VideoJs)
    ).resolves.toHaveProperty('engine', VideoPlayer.VideoJs);
    expect(loadArtPlayer).not.toHaveBeenCalled();
    expect(loadHtml5Player).not.toHaveBeenCalled();

    const engines = await loadWebPlaybackEngines();
    expect(engines).toHaveLength(3);
    expect(engines[0]).toHaveProperty('engine', VideoPlayer.ArtPlayer);
    expect(engines[1]).toHaveProperty('engine', VideoPlayer.Html5Player);
    expect(engines[2]).toHaveProperty('engine', VideoPlayer.VideoJs);
});

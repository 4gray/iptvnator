import { loadWebPlaybackEngines } from '@iptvnator/ui/playback/web-engines';

export const ready = Promise.all([
    loadWebPlaybackEngines(),
    import('@iptvnator/playlist/m3u/feature-player'),
]);

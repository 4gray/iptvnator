import {
    readSavedEpisodeViewMode,
    saveEpisodeViewMode,
} from './episode-view-mode';

describe('episode view mode', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.removeItem('iptvnator_episode_view_mode');
    });

    it('round-trips the saved choice and defaults to list', () => {
        expect(readSavedEpisodeViewMode()).toBe('list');
        saveEpisodeViewMode('grid');
        expect(readSavedEpisodeViewMode()).toBe('grid');
    });

    it('falls back to list and keeps going when storage is unavailable', () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('blocked');
        });
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('blocked');
        });

        expect(readSavedEpisodeViewMode()).toBe('list');
        expect(() => saveEpisodeViewMode('grid')).not.toThrow();
    });
});

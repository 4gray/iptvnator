import {
    projectXtreamContentForSave,
    XTREAM_CONTENT_PROJECTION_KILL_SWITCH_KEY,
} from './xtream-content-save-projection';

describe('projectXtreamContentForSave', () => {
    const movie = {
        stream_id: 7,
        name: 'Synthetic Movie',
        category_id: '3',
        stream_icon: 'https://images.example.com/7.jpg',
        added: '1760000000',
        plot: 'A long synthetic plot',
        cast: 'Synthetic Cast',
        container_extension: 'mkv',
    };

    afterEach(() => localStorage.clear());

    it('keeps only the stored fields and leaves the input alone', () => {
        const streams = [movie];
        const projected = projectXtreamContentForSave(streams);

        expect(projected).toEqual([
            {
                stream_id: 7,
                name: 'Synthetic Movie',
                category_id: '3',
                stream_icon: 'https://images.example.com/7.jpg',
                added: '1760000000',
            },
        ]);
        expect(streams[0]).toBe(movie);
        expect(movie.plot).toBe('A long synthetic plot');
    });

    it('sends whole items behind the kill switch', () => {
        localStorage.setItem(XTREAM_CONTENT_PROJECTION_KILL_SWITCH_KEY, 'off');
        const streams = [movie];

        expect(projectXtreamContentForSave(streams)).toBe(streams);
    });
});

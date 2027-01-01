import {
    projectXtreamContentStream,
    XTREAM_CONTENT_STREAM_FIELDS,
} from './xtream-content-stream-fields';

describe('projectXtreamContentStream', () => {
    it('keeps every stored field and nothing else', () => {
        const stored = Object.fromEntries(
            XTREAM_CONTENT_STREAM_FIELDS.map((field, index) => [field, index])
        );

        expect(
            projectXtreamContentStream({
                ...stored,
                plot: 'A long synthetic plot',
                category_ids: [1],
            })
        ).toEqual(stored);
    });

    it('leaves absent fields absent and keeps falsy values', () => {
        expect(
            projectXtreamContentStream({
                stream_id: 0,
                name: '',
                title: undefined,
                rating: null,
            })
        ).toEqual({ stream_id: 0, name: '', rating: null });
    });
});

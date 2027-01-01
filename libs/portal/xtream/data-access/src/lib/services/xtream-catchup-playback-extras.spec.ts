import { buildXtreamArchiveSeek } from './xtream-catchup-playback-extras';

const START = 1775296800;
const NOW = START + 86_400;
const urlFrom = (from: number) => `http://demo.example/archive/${from}.ts`;

describe('buildXtreamArchiveSeek', () => {
    it('lists one URL per minute of a finished programme', () => {
        expect(
            buildXtreamArchiveSeek(START, START + 150, urlFrom, NOW)
        ).toEqual({
            durationSeconds: 150,
            stepSeconds: 60,
            urls: [urlFrom(START), urlFrom(START + 60), urlFrom(START + 120)],
        });
    });

    it.each([
        ['an empty window', START, START],
        ['a running programme', START, NOW + 60],
        ['a window over 12 hours', START, START + 12 * 3600 + 1],
    ])('gives none for %s', (_label, start, stop) => {
        expect(
            buildXtreamArchiveSeek(start, stop, urlFrom, NOW)
        ).toBeUndefined();
    });

    it('gives none when a URL cannot be built', () => {
        expect(
            buildXtreamArchiveSeek(START, START + 60, () => '', NOW)
        ).toBeUndefined();
    });
});

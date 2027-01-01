import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    fileSubtitles,
    nativeTrackOptions,
    restoreSubtitleLanguage,
} from '@iptvnator/tv/data-access';
import { trackLanguageCode, trackLanguageName } from '@iptvnator/tv/util';

function storage() {
    const values: Record<string, string> = {};
    (globalThis as unknown as { window: unknown }).window = {
        localStorage: {
            getItem: (key: string) => values[key] ?? null,
            setItem: (key: string, value: string) => void (values[key] = value),
        },
    };
    return values;
}
function fileWith(languages: string[]) {
    const video = {
        audioTracks: [],
        textTracks: [],
    } as unknown as HTMLVideoElement;
    const subtitles = {
        languages,
        active: -1,
        select(position: number) {
            subtitles.active = position;
        },
    };
    fileSubtitles.set(video, subtitles);
    return { video, subtitles };
}

test('language codes cut by the TV still name and match their language', () => {
    assert.equal(trackLanguageName('tu  '), 'Türkçe');
    assert.equal(trackLanguageCode('TUR'), 'tr');
    assert.equal(trackLanguageName('xx'), 'XX');
    assert.equal(trackLanguageName('und'), '');
});

test('subtitles the Samsung player reads from the file fill the track chooser', () => {
    const values = storage();
    const { video, subtitles } = fileWith(['tu', 'de', 'tu', '']);
    const options = () => nativeTrackOptions(video, () => true).subtitles;
    assert.deepEqual(
        options().map(({ label, selected }) => [label, selected]),
        [
            ['Off', true],
            ['Türkçe', false],
            ['Deutsch', false],
            ['Türkçe 2', false],
            ['Subtitle 4', false],
        ]
    );
    assert.equal(options()[2].choose(), true);
    assert.equal(subtitles.active, 1);
    assert.equal(options()[2].selected, true);
    assert.equal(values['iptvnator-tv-subtitle-language'], 'de');

    // The next title turns the remembered language back on.
    const next = fileWith(['en', 'ger']);
    restoreSubtitleLanguage(next.video);
    assert.equal(next.subtitles.active, 1);

    assert.equal(options()[0].choose(), true);
    assert.equal(subtitles.active, -1);
    const later = fileWith(['de']);
    restoreSubtitleLanguage(later.video);
    assert.equal(later.subtitles.active, -1);
});

test('a title that is no longer playing cannot change subtitles', () => {
    storage();
    const { video, subtitles } = fileWith(['de']);
    assert.equal(
        nativeTrackOptions(video, () => false).subtitles[1].choose(),
        false
    );
    assert.equal(subtitles.active, -1);
});

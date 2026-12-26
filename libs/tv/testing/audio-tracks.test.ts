import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    activeAudioTrack,
    audioLanguage,
    audioTrackName,
    preferredAudioTrack,
    selectAudioTrack,
} from '@iptvnator/tv/util';

const track = (language: string, enabled = false, label = '') => ({
    language,
    label,
    enabled,
});

test('language codes from streams and truncated Tizen codes share one form', () => {
    for (const code of ['tr', 'tur', 'tu', 'tr-TR', 'TUR'])
        assert.equal(audioLanguage(code), 'tr');
    assert.equal(audioLanguage('ger'), 'de');
    assert.equal(audioLanguage('xyz'), 'xyz');
});

test('track names prefer the label, then the language, then the position', () => {
    assert.equal(
        audioTrackName(track('en', false, 'Commentary'), 0),
        'Commentary'
    );
    assert.equal(audioTrackName(track('tu'), 1), 'Türkçe');
    assert.equal(audioTrackName(track('xyz'), 1), 'XYZ');
    assert.equal(audioTrackName(track('und'), 1), 'Track 2');
    assert.equal(audioTrackName(track(''), 0), 'Track 1');
});

test('selecting a track leaves exactly one enabled and ignores bad indexes', () => {
    const tracks = [track('en', true), track('tu'), track('ge')];
    selectAudioTrack(tracks, 1);
    assert.deepEqual(
        tracks.map((t) => t.enabled),
        [false, true, false]
    );
    selectAudioTrack(tracks, 9);
    assert.equal(activeAudioTrack(tracks), 1);
});

test('a stored language is matched across code variants, otherwise nothing changes', () => {
    const tracks = [track('en', true), track('tu')];
    assert.equal(preferredAudioTrack(tracks, 'tr'), 1);
    assert.equal(preferredAudioTrack(tracks, 'fr'), -1);
    assert.equal(preferredAudioTrack(tracks, null), -1);
});

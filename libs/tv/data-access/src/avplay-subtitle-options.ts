import { trackLanguageCode, trackLanguageName } from '@iptvnator/tv/util';
import { subtitlesOf } from './avplay-session';
import type { TrackOption } from './native-media-tracks';

const LANGUAGE_KEY = 'iptvnator-tv-subtitle-language';

function storedLanguage() {
    try {
        return window.localStorage.getItem(LANGUAGE_KEY);
    } catch {
        return null;
    }
}
function storeLanguage(language: string) {
    try {
        window.localStorage.setItem(LANGUAGE_KEY, language);
    } catch {
        // The choice still applies to this title.
    }
}
/** Files often hold several tracks per language: "Türkçe", "Türkçe 2". */
function trackNames(languages: string[]) {
    const seen: Record<string, number> = {};
    return languages.map((language, index) => {
        const name = trackLanguageName(language) || `Subtitle ${index + 1}`;
        seen[name] = (seen[name] ?? 0) + 1;
        return seen[name] > 1 ? `${name} ${seen[name]}` : name;
    });
}
/** Turns the last chosen language back on. Subtitles stay off until one is chosen. */
export function restoreSubtitleLanguage(video: HTMLVideoElement) {
    const subtitles = subtitlesOf(video);
    const wanted = storedLanguage();
    if (!subtitles || !wanted || subtitles.active >= 0) return;
    const position = subtitles.languages.findIndex(
        (language) => trackLanguageCode(language) === wanted
    );
    if (position >= 0) subtitles.select(position);
}
/** Subtitles the Samsung player reads from the file, as track chooser rows. */
export function avplaySubtitleOptions(
    video: HTMLVideoElement,
    owns: () => boolean
): TrackOption[] {
    const subtitles = subtitlesOf(video);
    if (!subtitles?.languages.length) return [];
    const choose = (position: number) => {
        if (!owns() || subtitlesOf(video) !== subtitles) return false;
        subtitles.select(position);
        storeLanguage(
            position >= 0
                ? trackLanguageCode(subtitles.languages[position])
                : ''
        );
        return true;
    };
    return ['Off', ...trackNames(subtitles.languages)].map(
        (label, index): TrackOption => ({
            label,
            selected: subtitles.active === index - 1,
            choose: () => choose(index - 1),
        })
    );
}

import {
    defaultSubtitleStyle,
    subtitleChoices,
    type SubtitleSetting,
    type SubtitleStyle,
} from './subtitle-style';
import { tvStorageKey } from '@iptvnator/tv/util';
import { tvLog } from './tv-log';

const KEY = tvStorageKey('iptvnator.tv.subtitles');

interface SubtitlePrefs {
    /** Off until the viewer first turns subtitles on. */
    on: boolean;
    language: string;
    style: SubtitleStyle;
}

export function loadSubtitlePrefs(): SubtitlePrefs {
    let saved: Partial<SubtitlePrefs> | null = null;
    try {
        saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    } catch {
        // Unreadable or unavailable storage: start from the defaults.
    }
    const style: Record<string, unknown> = { ...defaultSubtitleStyle };
    for (const key of Object.keys(subtitleChoices) as SubtitleSetting[]) {
        const value = saved?.style?.[key];
        if (subtitleChoices[key].some(({ id }) => id === value))
            style[key] = value;
    }
    return {
        on: saved?.on === true,
        language: typeof saved?.language === 'string' ? saved.language : '',
        style: style as SubtitleStyle,
    };
}

export function saveSubtitlePrefs(prefs: SubtitlePrefs) {
    try {
        localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
        // The choice still applies until the app closes.
        tvLog().warn('player', 'Subtitle settings could not be saved');
    }
}

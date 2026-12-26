export interface TvAudioTrack {
    language: string;
    label: string;
    enabled: boolean;
}
export interface TvAudioTrackList {
    readonly length: number;
    [index: number]: TvAudioTrack;
    addEventListener?(type: string, listener: () => void): void;
    removeEventListener?(type: string, listener: () => void): void;
}
/**
 * Streams tag languages with ISO 639-1 or 639-2 codes, and Tizen 5.0 cuts the
 * three-letter ones to two ("tur" arrives as "tu"). The first code is canonical.
 */
const languages: [name: string, ...codes: string[]][] = [
    ['English', 'en', 'eng'],
    ['Türkçe', 'tr', 'tur', 'tu'],
    ['Deutsch', 'de', 'deu', 'ger', 'ge'],
    ['Français', 'fr', 'fra', 'fre'],
    ['Español', 'es', 'spa', 'sp'],
    ['Italiano', 'it', 'ita'],
    ['Português', 'pt', 'por', 'po'],
    ['Русский', 'ru', 'rus'],
    ['العربية', 'ar', 'ara'],
    ['日本語', 'ja', 'jpn', 'jp'],
    ['한국어', 'ko', 'kor'],
];
function known(code: string) {
    const base = code.toLowerCase().split(/[-_]/)[0];
    return languages.find(([, ...codes]) => codes.indexOf(base) >= 0);
}
export function audioLanguage(code: string): string {
    return known(code)?.[1] ?? code.toLowerCase();
}
export function audioTrackName(track: TvAudioTrack, index: number): string {
    return (
        track.label ||
        known(track.language)?.[0] ||
        (track.language && track.language !== 'und'
            ? track.language.toUpperCase()
            : `Track ${index + 1}`)
    );
}
export function selectAudioTrack(tracks: TvAudioTrackList, index: number) {
    if (!tracks[index]) return;
    // Enable first: with every track off, playback may go silent.
    tracks[index].enabled = true;
    for (let i = 0; i < tracks.length; i++)
        if (i !== index) tracks[i].enabled = false;
}
export function activeAudioTrack(tracks: TvAudioTrackList): number {
    for (let i = 0; i < tracks.length; i++) if (tracks[i].enabled) return i;
    return -1;
}
export function preferredAudioTrack(
    tracks: TvAudioTrackList,
    language: string | null
): number {
    if (language)
        for (let i = 0; i < tracks.length; i++)
            if (audioLanguage(tracks[i].language) === language) return i;
    return -1;
}

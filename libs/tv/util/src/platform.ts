export type TvPlatform = 'webos' | 'tizen' | 'browser';

export function detectTvPlatform(
    userAgent: string,
    hasTizen: boolean
): TvPlatform {
    if (hasTizen || /\bTizen\b/i.test(userAgent)) return 'tizen';
    if (/web0s|webos|netcast/i.test(userAgent)) return 'webos';
    return 'browser';
}

export const tvPlatformLabels: Record<TvPlatform, string> = {
    webos: 'webOS TV',
    tizen: 'Samsung Tizen TV',
    browser: 'Web browser',
};

export const tvBackCodes = { webos: 461, tizen: 10009 } as const;

/**
 * A packaged TV app runs from `file:`. TVs may then send `Origin: null`, which
 * the desktop-hosted server refuses, so phone pairing cannot finish there yet.
 */
export function phonePairingAvailable(protocol: string): boolean {
    return protocol === 'http:' || protocol === 'https:';
}

/** Some legacy keyboards send only keyCode 8. Never confuse the remote Back codes with erase. */
export function isEraseKey(event: { key?: string; keyCode?: number }): boolean {
    if (
        event.keyCode === tvBackCodes.webos ||
        event.keyCode === tvBackCodes.tizen
    )
        return false;
    return (
        event.key === 'Backspace' ||
        (event.keyCode === 8 && (!event.key || event.key === 'Unidentified'))
    );
}

/** Editing controls decide locally whether an erase key belongs to text entry. */
export function isBackKey(event: { key?: string; keyCode?: number }): boolean {
    return (
        event.keyCode === tvBackCodes.webos ||
        event.keyCode === tvBackCodes.tizen ||
        event.key === 'Escape' ||
        event.key === 'BrowserBack' ||
        isEraseKey(event)
    );
}
export const tvMediaKeys = [
    { name: 'MediaPlay', code: 415, action: 'play' },
    { name: 'MediaPause', code: 19, action: 'pause' },
    { name: 'MediaStop', code: 413, action: 'stop' },
    { name: 'MediaRewind', code: 412, action: 'rewind' },
    { name: 'MediaFastForward', code: 417, action: 'forward' },
    { name: 'MediaPlayPause', code: 10252, action: 'toggle' },
] as const;
export type TvMediaAction = (typeof tvMediaKeys)[number]['action'];
export const mediaKeyAction = (code: number): TvMediaAction | undefined =>
    tvMediaKeys.find((key) => key.code === code)?.action;

import type { DownloadPlatform } from './platforms';

/**
 * Best-effort guess of the visitor's desktop OS, used only to pre-select a
 * download button. Runs in the browser; the server-rendered markup must
 * already be correct for the "unknown" case, since the guess can be wrong and
 * phones get `null`.
 *
 * Sources are consulted in order of trust: the user-agent string first (every
 * browser sends one and it is what a visitor's spoofing or testing tools
 * change), then the client-hints platform, then the deprecated
 * `navigator.platform`. The first source that yields a verdict wins, so a
 * source that is silent (an empty hint) falls through instead of vetoing.
 *
 * iPadOS asks for desktop sites with a Macintosh user agent and `MacIntel`
 * platform, so a "mac" verdict is only trusted on a device without touch
 * points — no Mac has a touch screen, every iPad reports several.
 */
export function detectPlatform(): DownloadPlatform | null {
  if (typeof navigator === 'undefined') {
    return null;
  }
  const hints = (navigator as Navigator & { userAgentData?: { platform?: string; mobile?: boolean } }).userAgentData;
  if (hints?.mobile) {
    return null;
  }
  const sources = [navigator.userAgent, hints?.platform, navigator.platform];
  for (const source of sources) {
    const verdict = classify(source ?? '');
    if (verdict === 'macos' && navigator.maxTouchPoints > 0) {
      return null;
    }
    if (verdict !== undefined) {
      return verdict;
    }
  }
  return null;
}

/** A handset, where neither a desktop installer nor a desktop screenshot is the next step. */
export function isPhone(): boolean {
  const hints = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  return hints?.mobile === true || /iphone|ipod|android.*mobile/i.test(navigator.userAgent);
}

/** `null` means "a phone, tablet or TV, offer nothing"; `undefined` means "no opinion". */
function classify(source: string): DownloadPlatform | null | undefined {
  if (!source) {
    return undefined;
  }
  if (/android|iphone|ipad|ipod|mobile|web0s|webos|tizen|smart-?tv/i.test(source)) {
    return null;
  }
  if (/mac/i.test(source)) {
    return 'macos';
  }
  if (/win/i.test(source)) {
    return 'windows';
  }
  if (/linux|x11|cros/i.test(source)) {
    return 'linux';
  }
  return undefined;
}

import type { CatalogQuality } from './catalog-label.model';

const QUALITY =
    /(?<![\p{L}\p{N}])(?:(4k|8k|uhd|2160p)|(fhd|1080[pi])|(hd|720[pi])|(sd|576[pi]|480[pi]))(?![\p{L}\p{N}])/iu;

const WORD = '(?:4k|8k|uhd|fhd|hd|sd|hevc|(?:2160|1080|720|576|480)[pi])';
const TRAILING = new RegExp(
    `[\\s_-]+(?:\\[${WORD}\\]|\\(${WORD}\\)|${WORD})\\s*$`,
    'i'
);

/** The first picture format a text names; codecs say nothing about it. */
export function readQuality(
    text: string | null | undefined
): CatalogQuality | null {
    const match = QUALITY.exec(text ?? '');
    if (!match) return null;
    if (match[1]) return '4K';
    if (match[2]) return 'FHD';
    return match[3] ? 'HD' : 'SD';
}

export function withoutTrailingQuality(title: string): string {
    let name = title;
    while (TRAILING.test(name)) name = name.replace(TRAILING, '');
    return name;
}

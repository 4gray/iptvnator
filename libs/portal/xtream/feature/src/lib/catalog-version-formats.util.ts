import { parseTitleMetadata } from '@iptvnator/portal/shared/data-access';

/** Best first; the names a viewer knows from the titles themselves. */
const FORMATS = ['4K', '1440p', 'FHD', 'HD', 'SD'] as const;

const FORMAT_OF_QUALITY: Readonly<Record<string, (typeof FORMATS)[number]>> = {
    '2160p': '4K',
    '1440p': '1440p',
    '1080p': 'FHD',
    '720p': 'HD',
    HD: 'HD',
    '576p': 'SD',
    '480p': 'SD',
};

const TRAILING_FORMAT =
    /[\s_-]+[[(]?(?:4k|uhd|fhd|hd|sd|(?:2160|1440|1080|720|576|480)p)[\])]?\s*$/i;

/**
 * Picture formats of the versions behind one card, as their titles or else
 * their categories state them. Most catalogs state none: nothing is guessed.
 */
export function catalogVersionFormats(
    versions: readonly { title: string; category: string }[]
): string[] {
    const found = new Set(
        versions.map(({ title, category }) => {
            const quality = (
                parseTitleMetadata(title).quality ??
                parseTitleMetadata(category).quality
            )?.value;
            return quality && FORMAT_OF_QUALITY[quality];
        })
    );
    return FORMATS.filter((format) => found.has(format));
}

/** "Red Harbor 4K" stands for every format, so the card drops its own. */
export function withoutTrailingFormat(title: string): string {
    let name = title;
    while (TRAILING_FORMAT.test(name)) {
        name = name.replace(TRAILING_FORMAT, '');
    }
    return name.trim() || title;
}

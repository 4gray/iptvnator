import {
    escapeMarketingSvg,
    marketingHash,
    marketingPalette,
    marketingSvgDocument,
    marketingTitleFromSlug,
    renderMarketingLogoSvg,
} from '@iptvnator/shared/marketing-fixtures';

export type MarketingAssetKind =
    'backdrop' | 'episode' | 'logo' | 'poster' | 'season';

export function renderMarketingAssetSvg(
    kind: MarketingAssetKind,
    slug: string,
    size: string | undefined
): string {
    const { width, height } = parseSize(size, kind);
    const title = marketingTitleFromSlug(slug);
    const palette = marketingPalette(`${kind}:${slug}`);
    if (kind === 'logo') {
        return renderMarketingLogoSvg(slug, size);
    }

    if (kind === 'backdrop' || kind === 'episode') {
        const skylineY = height * 0.7;
        const heroX = width * (0.34 + (marketingHash(slug) % 20) / 100);
        const heroY = height * 0.38;
        const accentX =
            width * (0.68 + (marketingHash(`${slug}:light`) % 16) / 100);

        return marketingSvgDocument(
            width,
            height,
            `
            <defs>
                <linearGradient id="sky" x1="0" x2="1" y1="0" y2="1">
                    <stop offset="0%" stop-color="${palette[0]}" />
                    <stop offset="48%" stop-color="${palette[1]}" />
                    <stop offset="100%" stop-color="${palette[2]}" />
                </linearGradient>
                <radialGradient id="flare" cx="70%" cy="28%" r="52%">
                    <stop offset="0%" stop-color="#fff4d2" stop-opacity="0.74" />
                    <stop offset="42%" stop-color="#ffffff" stop-opacity="0.22" />
                    <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
                </radialGradient>
                <radialGradient id="groundGlow" cx="42%" cy="86%" r="66%">
                    <stop offset="0%" stop-color="#ffffff" stop-opacity="0.24" />
                    <stop offset="100%" stop-color="#000000" stop-opacity="0" />
                </radialGradient>
                <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation="${Math.max(8, width * 0.015)}" />
                </filter>
            </defs>
            <rect width="100%" height="100%" fill="url(#sky)" />
            <rect width="100%" height="100%" fill="url(#flare)" />
            <rect width="100%" height="100%" fill="url(#groundGlow)" />
            <circle cx="${accentX}" cy="${height * 0.26}" r="${Math.min(width, height) * 0.18}" fill="#ffffff" opacity="0.18" filter="url(#soft)" />
            <path d="M ${width * 0.02} ${height * 0.78} C ${width * 0.22} ${height * 0.48}, ${width * 0.48} ${height * 0.92}, ${width * 0.98} ${height * 0.5}" fill="none" stroke="#ffffff" stroke-width="${Math.max(6, width * 0.012)}" stroke-linecap="round" opacity="0.18" />
            <path d="M ${width * 0.08} ${height * 0.18} L ${width * 0.96} ${height * 0.58}" stroke="#ffffff" stroke-width="${Math.max(2, width * 0.003)}" opacity="0.16" />
            <path d="M ${width * 0.92} ${height * 0.12} L ${width * 0.2} ${height * 0.66}" stroke="#ffffff" stroke-width="${Math.max(2, width * 0.003)}" opacity="0.12" />
            <path d="M ${width * 0.02} ${skylineY} L ${width * 0.02} ${height} L ${width * 0.98} ${height} L ${width * 0.98} ${skylineY + height * 0.08} L ${width * 0.9} ${skylineY + height * 0.08} L ${width * 0.9} ${skylineY - height * 0.05} L ${width * 0.8} ${skylineY - height * 0.05} L ${width * 0.8} ${skylineY + height * 0.02} L ${width * 0.7} ${skylineY + height * 0.02} L ${width * 0.7} ${skylineY - height * 0.11} L ${width * 0.6} ${skylineY - height * 0.11} L ${width * 0.6} ${skylineY + height * 0.05} L ${width * 0.5} ${skylineY + height * 0.05} L ${width * 0.5} ${skylineY - height * 0.04} L ${width * 0.39} ${skylineY - height * 0.04} L ${width * 0.39} ${skylineY + height * 0.09} L ${width * 0.28} ${skylineY + height * 0.09} L ${width * 0.28} ${skylineY - height * 0.02} L ${width * 0.18} ${skylineY - height * 0.02} L ${width * 0.18} ${skylineY + height * 0.1} L ${width * 0.08} ${skylineY + height * 0.1} L ${width * 0.08} ${skylineY - height * 0.06} Z" fill="#030712" opacity="0.68" />
            <path d="M ${heroX - width * 0.1} ${heroY + height * 0.06} C ${heroX - width * 0.3} ${heroY + height * 0.22}, ${heroX - width * 0.24} ${heroY + height * 0.46}, ${heroX + width * 0.02} ${heroY + height * 0.48} C ${heroX - width * 0.02} ${heroY + height * 0.24}, ${heroX + width * 0.02} ${heroY + height * 0.1}, ${heroX + width * 0.08} ${heroY + height * 0.02} Z" fill="#090b13" opacity="0.72" />
            <ellipse cx="${heroX}" cy="${heroY}" rx="${width * 0.035}" ry="${height * 0.065}" fill="#151722" opacity="0.9" />
            <path d="M ${heroX - width * 0.045} ${heroY + height * 0.07} L ${heroX + width * 0.052} ${heroY + height * 0.07} L ${heroX + width * 0.09} ${heroY + height * 0.36} L ${heroX - width * 0.08} ${heroY + height * 0.36} Z" fill="#0d1020" opacity="0.92" />
            <path d="M ${heroX - width * 0.02} ${heroY + height * 0.14} L ${heroX + width * 0.045} ${heroY + height * 0.14} L ${heroX + width * 0.01} ${heroY + height * 0.22} Z" fill="#ffffff" opacity="0.34" />
            <ellipse cx="${heroX + width * 0.01}" cy="${skylineY + height * 0.23}" rx="${width * 0.22}" ry="${height * 0.045}" fill="#000000" opacity="0.28" filter="url(#soft)" />
            `
        );
    }

    const titleFontSize = height * 0.07;
    const subLabel =
        kind === 'season' ? 'SEASON HERO ART' : 'FICTIONAL HERO FEATURE';
    const creditLine = creditLineFor(`${kind}:${slug}`);
    const cityY = height * 0.74;
    const titleLines = title
        .split(/\s+/)
        .reduce<string[]>((lines, word) => {
            const current = lines.at(-1) ?? '';
            if (`${current} ${word}`.trim().length > 13 && current) {
                lines.push(word);
            } else if (lines.length === 0) {
                lines.push(word);
            } else {
                lines[lines.length - 1] = `${current} ${word}`.trim();
            }
            return lines;
        }, [])
        .slice(0, 3);

    return marketingSvgDocument(
        width,
        height,
        `
        <defs>
            <linearGradient id="bg" x1="0" x2="1" y1="0" y2="1">
                <stop offset="0%" stop-color="${palette[0]}" />
                <stop offset="56%" stop-color="${palette[1]}" />
                <stop offset="100%" stop-color="${palette[2]}" />
            </linearGradient>
            <radialGradient id="light" cx="70%" cy="22%" r="68%">
                <stop offset="0%" stop-color="#ffffff" stop-opacity="0.38" />
                <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
            </radialGradient>
        </defs>
        <rect width="100%" height="100%" fill="url(#bg)" />
        <rect width="100%" height="100%" fill="url(#light)" />
        <polygon points="${width * 0.7},${height * 0.04} ${width * 0.78},${height * 0.32} ${width * 0.95},${height * 0.28} ${width * 0.82},${height * 0.5} ${width * 0.9},${height * 0.8} ${width * 0.66},${height * 0.54} ${width * 0.48},${height * 0.62} ${width * 0.58},${height * 0.38}" fill="#ffffff" opacity="0.18" />
        <circle cx="${width * 0.18}" cy="${height * 0.22}" r="${Math.min(width, height) * 0.22}" fill="#ffffff" opacity="0.14" />
        <circle cx="${width * 0.86}" cy="${height * 0.76}" r="${Math.min(width, height) * 0.3}" fill="#000000" opacity="0.2" />
        <path d="M ${width * -0.1} ${height * 0.78} C ${width * 0.24} ${height * 0.48}, ${width * 0.52} ${height * 0.92}, ${width * 1.1} ${height * 0.42}" fill="none" stroke="#ffffff" stroke-width="${Math.max(10, width * 0.025)}" stroke-linecap="round" opacity="0.2" />
        <path d="M ${width * 0.16} ${height * 0.28} C ${width * 0.32} ${height * 0.08}, ${width * 0.58} ${height * 0.08}, ${width * 0.76} ${height * 0.3} C ${width * 0.62} ${height * 0.44}, ${width * 0.36} ${height * 0.44}, ${width * 0.16} ${height * 0.28} Z" fill="#000000" opacity="0.24" />
        <circle cx="${width * 0.36}" cy="${height * 0.27}" r="${Math.max(8, width * 0.035)}" fill="#ffffff" opacity="0.5" />
        <circle cx="${width * 0.58}" cy="${height * 0.27}" r="${Math.max(8, width * 0.035)}" fill="#ffffff" opacity="0.5" />
        <path d="M ${width * 0.06} ${cityY} L ${width * 0.06} ${height * 0.92} L ${width * 0.96} ${height * 0.92} L ${width * 0.96} ${cityY + height * 0.08} L ${width * 0.88} ${cityY + height * 0.08} L ${width * 0.88} ${cityY - height * 0.04} L ${width * 0.78} ${cityY - height * 0.04} L ${width * 0.78} ${cityY + height * 0.03} L ${width * 0.66} ${cityY + height * 0.03} L ${width * 0.66} ${cityY - height * 0.09} L ${width * 0.55} ${cityY - height * 0.09} L ${width * 0.55} ${cityY + height * 0.05} L ${width * 0.44} ${cityY + height * 0.05} L ${width * 0.44} ${cityY - height * 0.02} L ${width * 0.32} ${cityY - height * 0.02} L ${width * 0.32} ${cityY + height * 0.07} L ${width * 0.2} ${cityY + height * 0.07} L ${width * 0.2} ${cityY - height * 0.05} Z" fill="#050812" opacity="0.58" />
        <path d="M ${width * 0.06} ${height * 0.09} L ${width * 0.94} ${height * 0.09}" stroke="#ffffff" stroke-width="2" opacity="0.28" />
        <text x="${width * 0.08}" y="${height * 0.15}" font-family="Arial, Helvetica, sans-serif" font-size="${Math.max(11, height * 0.025)}" font-weight="700" letter-spacing="3" fill="#ffffff" opacity="0.76">${subLabel}</text>
        ${titleLines
            .map(
                (line, index) =>
                    `<text x="${width * 0.08}" y="${height * 0.58 + index * titleFontSize * 1.05}" font-family="Arial, Helvetica, sans-serif" font-size="${titleFontSize}" font-weight="900" fill="#ffffff">${escapeMarketingSvg(line.toUpperCase())}</text>`
            )
            .join('')}
        <text x="${width * 0.08}" y="${height * 0.84}" font-family="Arial, Helvetica, sans-serif" font-size="${Math.max(11, height * 0.024)}" font-weight="800" fill="#ffffff" opacity="0.76">${escapeMarketingSvg(creditLine)}</text>
        <text x="${width * 0.08}" y="${height * 0.9}" font-family="Arial, Helvetica, sans-serif" font-size="${Math.max(12, height * 0.028)}" font-weight="700" fill="#ffffff" opacity="0.72">IPTVnator fictional demo artwork</text>
        `
    );
}

function parseSize(
    size: string | undefined,
    kind: MarketingAssetKind
): { width: number; height: number } {
    const fallback =
        kind === 'backdrop'
            ? { width: 1280, height: 720 }
            : kind === 'episode'
              ? { width: 600, height: 338 }
              : kind === 'logo'
                ? { width: 256, height: 256 }
                : { width: 300, height: 450 };
    const match = size?.match(/^(\d+)x(\d+)$/);
    if (!match) {
        return fallback;
    }
    return {
        width: Number(match[1]),
        height: Number(match[2]),
    };
}

function creditLineFor(seed: string): string {
    const credits = [
        'STARRING MARA SOL / THEO QUILL / IRIS VALE',
        'STARRING LENA VOSS / MATEO RINN / CORA VALE',
        'STARRING KAI MERCER / NOVA BELL / REN SATO',
        'STARRING ANIKA FERN / MILO GREY / PAX ARDEN',
        'STARRING NICO REED / TESSA MOON / BRAM COLE',
        'STARRING ELLE FENN / RAFI NORTH / MIRA STONE',
    ];
    return credits[marketingHash(seed) % credits.length];
}

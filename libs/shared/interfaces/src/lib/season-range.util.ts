// Imported through its own subpath: not re-exported from the barrel, which is
// part of the startup import graph.

// Keep the literal vocabulary aligned with season-marker.util.ts for compile-time Unicode lowering.
const SEASON_RANGE_PATTERNS = [
    /(?:^|[^\d])(\d{1,2})\s*[-–—]\s*(\d{1,2})\s*(?:season|сезон|staffel|temporada|saison)(?:s|ы|ов)?(?!\p{L})/iu,
    /(?:^|[^\p{L}])(?:season|сезон|staffel|temporada|saison)(?:s|ы|ов)?[\s_.:]*(\d{1,2})\s*[-–—]\s*(\d{1,2})(?!\d)/iu,
    /(?:^|[\s([{_.-])s(\d{1,2})\s*[-–—]\s*s?(\d{1,2})(?=$|[\s)\]}_.-])/i,
];

/** An explicit multi-season range gives no season coordinates for a flat list. */
export function hasSeasonRangeInTitle(raw: string | null | undefined): boolean {
    return (
        !!raw &&
        SEASON_RANGE_PATTERNS.some((pattern) => {
            const match = raw.match(pattern);
            return (
                !!match &&
                Number(match[1]) > 0 &&
                Number(match[2]) > 0 &&
                Number(match[1]) !== Number(match[2])
            );
        })
    );
}

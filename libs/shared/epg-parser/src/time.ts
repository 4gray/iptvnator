import { parseISO } from 'date-fns/parseISO';

export const EPG_NAMED_OFFSETS = {
    Z: 'Z',
    UT: 'Z',
    UTC: 'Z',
    GMT: 'Z',
    BST: '+01:00',
    EST: '-05:00',
    EDT: '-04:00',
    CST: '-06:00',
    CDT: '-05:00',
    MST: '-07:00',
    MDT: '-06:00',
    PST: '-08:00',
    PDT: '-07:00',
} as const;

// Accept unpadded offsets present in older cached listings. Normalize them
// before parseISO, which expects two-digit hours and minutes.
const OFFSET_HOURS = String.raw`[01]\d|2[0-3]|\d`;
const NUMERIC_OFFSET = new RegExp(
    String.raw`^([+-])(${OFFSET_HOURS})(?::([0-5]?\d)|([0-5]\d))?$`
);
const TIMESTAMP_ZONE = String.raw`(?:(?:GMT|UTC)\s*)?[+-](?:${OFFSET_HOURS})(?::[0-5]?\d|[0-5]\d)?|${Object.keys(EPG_NAMED_OFFSETS).join('|')}`;
// Legacy timestamps can carry balanced display annotations after the zone.
const ZONE_SUFFIX = String.raw`(?:\s*(${TIMESTAMP_ZONE})(?:\s*(\([\s\S]*\)))?)?`;
const COMPACT_DATE_TIME = new RegExp(
    String.raw`^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?${ZONE_SUFFIX}$`,
    'i'
);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_TIME = new RegExp(
    String.raw`^(\d{4}-\d{2}-\d{2})[T\s]+(\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)${ZONE_SUFFIX}$`,
    'i'
);

function validZoneAnnotations(annotations: string): boolean {
    let depth = 0;
    for (const char of annotations) {
        if (char === '(') depth++;
        else if (char === ')' && depth > 0) depth--;
        else if (depth === 0 && char.trim() !== '') return false;
    }
    return depth === 0;
}

function parseWallTime(
    dateTime: string,
    zone = 'Z',
    annotations?: string
): number {
    if (annotations && !validZoneAnnotations(annotations)) return NaN;
    const upperZone = zone.toUpperCase();
    const offset =
        EPG_NAMED_OFFSETS[upperZone as keyof typeof EPG_NAMED_OFFSETS] ??
        upperZone
            .replace(/^(GMT|UTC)\s*/, '')
            .replace(
                NUMERIC_OFFSET,
                (
                    _,
                    sign: string,
                    hour: string,
                    colonMinute?: string,
                    compactMinute?: string
                ) =>
                    `${sign}${hour.padStart(2, '0')}:${(colonMinute ?? compactMinute ?? '0').padStart(2, '0')}`
            );
    // SQLite rounds extra fractional digits. Truncate them to the precision
    // the renderer uses before both import and comparison.
    const normalized = dateTime.replace(/(\.\d{3})\d+$/, '$1') + offset;
    return parseISO(normalized).getTime();
}

export function parseEpgTimestamp(input: string, fastCompact = false): number {
    const value = input.trim();
    const compact = COMPACT_DATE_TIME.exec(value);
    if (compact) {
        const [
            ,
            year,
            month,
            day,
            hour,
            minute,
            second = '00',
            zone,
            annotations,
        ] = compact;
        const wallTime = `${year}-${month}-${day}T${hour}:${minute}:${second}`;
        // Native parsing rolls impossible month-end dates forward. Leave
        // those days and all non-standard zone spellings to the strict parser.
        if (
            fastCompact &&
            day <= '28' &&
            zone &&
            !annotations &&
            /^[+-]\d{4}$/.test(zone)
        ) {
            return Date.parse(
                `${wallTime}${zone.slice(0, 3)}:${zone.slice(3)}`
            );
        }
        return parseWallTime(wallTime, zone, annotations);
    }
    if (ISO_DATE.test(value)) return parseWallTime(`${value}T00:00:00`);

    const iso = ISO_DATE_TIME.exec(value);
    return iso ? parseWallTime(`${iso[1]}T${iso[2]}`, iso[3], iso[4]) : NaN;
}

/** Normalize feed timestamps to UTC before SQLite staging. */
export function parseXmltvDate(input: string, fastCompact = false): string {
    const epoch = parseEpgTimestamp(input, fastCompact);
    return Number.isFinite(epoch) ? new Date(epoch).toISOString() : '';
}

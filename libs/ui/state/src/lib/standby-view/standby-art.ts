/**
 * The mascot drawings of the standby screens. Every drawing is a 1254-unit
 * square with the figure standing on its bottom edge; `waves` and `plug`
 * are points on it, in those units.
 */
export type StandbyMascot = 'welcome' | 'sources';

/** The side of the square the drawings were made on. */
export const STANDBY_ART_UNITS = 1254;

export interface StandbyWave {
    /** The antenna tip the rings leave from. */
    readonly x: number;
    readonly y: number;
    /** How far a ring travels before it has faded out. */
    readonly reach: number;
    readonly rings: number;
    /** Seconds one ring takes to travel `reach`. */
    readonly period: number;
}

export interface StandbyArt {
    readonly src: string;
    readonly waves: readonly StandbyWave[];
    /** Where signal wires from the page's cards arrive; none without it. */
    readonly plug: { readonly x: number; readonly y: number } | null;
}

export const STANDBY_ART: Readonly<Record<StandbyMascot, StandbyArt>> = {
    welcome: {
        src: 'assets/images/mascot/welcome.webp',
        waves: [
            { x: 663, y: 90, reach: 1980, rings: 4, period: 14 },
            { x: 220, y: 185, reach: 1010, rings: 3, period: 10 },
        ],
        plug: null,
    },
    sources: {
        src: 'assets/images/mascot/sources.webp',
        waves: [{ x: 242, y: 215, reach: 720, rings: 3, period: 10 }],
        plug: { x: 242, y: 215 },
    },
};

export interface StandbyRing {
    readonly cx: number;
    readonly cy: number;
    readonly r: number;
    readonly period: number;
    /** Negative, so the rings are already spread out on the first frame. */
    readonly delay: number;
    /** Where the ring rests when motion is off, as a share of its reach. */
    readonly rest: number;
}

export function standbyRings(art: StandbyArt): StandbyRing[] {
    const rings: StandbyRing[] = [];
    for (const wave of art.waves) {
        for (let index = 0; index < wave.rings; index++) {
            rings.push({
                cx: wave.x,
                cy: wave.y,
                r: wave.reach,
                period: wave.period,
                delay: -(index * wave.period) / wave.rings,
                rest: (index + 1) / (wave.rings + 1),
            });
        }
    }
    return rings;
}

export interface StandbyBox {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
}

/** Less room than this between a card and the plug draws no wire. */
const MIN_WIRE_RUN = 72;

/**
 * One curve per card, from the middle of its right edge to the plug on the
 * mascot. All boxes are in the same coordinates (the screen's own). Returns
 * nothing when the mascot is hidden or a card reaches too close to it.
 */
export function standbyWirePaths(
    cards: readonly StandbyBox[],
    mascot: StandbyBox,
    plug: StandbyArt['plug']
): string[] {
    if (!plug || mascot.width === 0 || cards.length === 0) return [];
    const scale = mascot.width / STANDBY_ART_UNITS;
    const endX = Math.round(mascot.left + plug.x * scale);
    const endY = Math.round(mascot.top + plug.y * scale);
    const paths: string[] = [];
    for (const card of cards) {
        const startX = Math.round(card.left + card.width);
        const startY = Math.round(card.top + card.height / 2);
        const run = endX - startX;
        if (run < MIN_WIRE_RUN) return [];
        const lead = Math.round(run * 0.55);
        paths.push(
            `M${startX},${startY} C${startX + lead},${startY} ${endX - lead},${endY} ${endX},${endY}`
        );
    }
    return paths;
}

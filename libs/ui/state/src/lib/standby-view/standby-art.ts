/**
 * The mascot drawings of the standby screens. Every drawing is a 1254-unit
 * square with the figure standing on its bottom edge; `waves` and `plug`
 * are points on it, in those units.
 */
export type StandbyMascot = keyof typeof STANDBY_ART;

/**
 * A small scene drawn above the mascot where the pane is tall enough:
 * `hearts` is a card whose heart lights up, `tape` a running time scale
 * with cards filling their progress bars.
 */
type StandbyMotif = 'hearts' | 'tape';

/** The side of the square the drawings were made on. */
export const STANDBY_ART_UNITS = 1254;

interface StandbyWave {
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
    readonly motif: StandbyMotif | null;
}

/** Plain standby drawings share the wave rhythm, anchored to each antenna pair. */
function drawing(
    name: string,
    [x, y]: [number, number],
    [leftX, leftY]: [number, number]
): StandbyArt {
    return {
        src: `assets/images/mascot/${name}.webp`,
        waves: [
            { x, y, reach: 1120, rings: 3, period: 12 },
            { x: leftX, y: leftY, reach: 640, rings: 2, period: 9 },
        ],
        plug: null,
        motif: null,
    };
}

export const STANDBY_ART = {
    search: drawing('search', [685, 98], [234, 201]),
    'no-results': drawing('no-results', [694, 98], [234, 199]),
    'tmdb-off': drawing('tmdb-off', [679, 98], [233, 199]),
    downloads: drawing('downloads', [703, 100], [246, 196]),
    sports: drawing('sports', [715, 100], [268, 195]),
    'recently-added': drawing('recently-added', [689, 94], [227, 183]),
    'channels-hidden': drawing('channels-hidden', [941, 132], [502, 151]),
    categories: drawing('categories', [686, 94], [238, 194]),
    'profiles-offline': drawing('profiles-offline', [679, 97], [229, 196]),
    welcome: {
        src: 'assets/images/mascot/welcome.webp',
        waves: [
            { x: 663, y: 90, reach: 1120, rings: 3, period: 14 },
            { x: 220, y: 185, reach: 640, rings: 2, period: 10 },
        ],
        plug: null,
        motif: null,
    },
    sources: {
        src: 'assets/images/mascot/sources.webp',
        waves: [{ x: 242, y: 215, reach: 720, rings: 3, period: 10 }],
        plug: { x: 242, y: 215 },
        motif: null,
    },
    favorites: {
        src: 'assets/images/mascot/favorites.webp',
        waves: [
            { x: 743, y: 95, reach: 1120, rings: 3, period: 12 },
            { x: 298, y: 205, reach: 640, rings: 2, period: 9 },
        ],
        plug: null,
        motif: 'hearts',
    },
    history: {
        src: 'assets/images/mascot/history.webp',
        waves: [
            { x: 780, y: 90, reach: 1120, rings: 3, period: 12 },
            { x: 317, y: 163, reach: 640, rings: 2, period: 9 },
        ],
        plug: null,
        motif: 'tape',
    },
} as const satisfies Record<string, StandbyArt>;

/**
 * The peeking mascot of the compact standby panel: it looks over the bottom
 * edge, which crosses the drawing at `edge` (its hands), in the same units.
 */
export const STANDBY_PEEK_ART = {
    src: 'assets/images/mascot/player.webp',
    edge: 1087,
    waves: [{ x: 879, y: 130, reach: 1100, rings: 3, period: 12 }],
} as const satisfies Pick<StandbyArt, 'src' | 'waves'> & {
    readonly edge: number;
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

export function standbyRings(art: Pick<StandbyArt, 'waves'>): StandbyRing[] {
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

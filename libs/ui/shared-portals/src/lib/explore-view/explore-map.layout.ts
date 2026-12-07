/** Where the Explore map puts its centre and each linked node. */
export interface ExploreMapPoint {
    x: number;
    y: number;
}

export interface ExploreMapLayout {
    centre: ExploreMapPoint;
    nodes: ExploreMapPoint[];
    /** Node scale: 1 on a roomy map, smaller when space is tight */
    scale: number;
}

/** Up to this many links sit on one ring; more alternate on two. */
const SINGLE_RING_LIMIT = 10;
/** Room for a node's label under it */
const LABEL_SPACE = 30;

/**
 * Lays the links on one ring around the centre, or on two alternating
 * rings when there are many, starting at twelve o'clock. The rings are
 * ellipses that follow the box, so a wide pane is used edge to edge
 * instead of leaving empty sides.
 */
export function layoutExploreMap(
    count: number,
    width: number,
    height: number
): ExploreMapLayout {
    const w = Math.max(width, 240);
    const h = Math.max(height, 240);
    const scale = Math.min(w, h) < 420 ? 0.78 : 1;
    const centre = { x: w / 2, y: h / 2 - 6 };
    const padX = 48 * scale;
    const padY = (44 + LABEL_SPACE) * scale;
    const outerX = Math.max(w / 2 - padX, 80);
    const outerY = Math.max(h / 2 - padY, 80);
    const twoRings = count > SINGLE_RING_LIMIT;
    const nodes: ExploreMapPoint[] = [];
    for (let index = 0; index < count; index++) {
        const angle = -Math.PI / 2 + (index * 2 * Math.PI) / Math.max(count, 1);
        const inner = twoRings && index % 2 === 1;
        const factor = inner ? 0.62 : 1;
        nodes.push({
            x: centre.x + Math.cos(angle) * outerX * factor,
            y: centre.y + Math.sin(angle) * outerY * factor,
        });
    }
    return { centre, nodes, scale };
}

/** Shortens a label to fit under a node, on a word boundary when it can. */
export function shortenExploreLabel(label: string, max = 18): string {
    const text = label.trim();
    if (text.length <= max) return text;
    const cut = text.slice(0, max - 1);
    const space = cut.lastIndexOf(' ');
    return `${(space > max * 0.55 ? cut.slice(0, space) : cut).replace(/\s+$/, '')}…`;
}

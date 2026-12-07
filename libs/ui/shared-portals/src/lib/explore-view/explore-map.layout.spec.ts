import { layoutExploreMap, shortenExploreLabel } from './explore-map.layout';

describe('layoutExploreMap', () => {
    it('starts at twelve o’clock and keeps every node inside the box', () => {
        const layout = layoutExploreMap(8, 800, 560);
        expect(layout.nodes).toHaveLength(8);
        expect(layout.nodes[0].x).toBeCloseTo(layout.centre.x);
        expect(layout.nodes[0].y).toBeLessThan(layout.centre.y);
        for (const node of layout.nodes) {
            expect(node.x).toBeGreaterThan(0);
            expect(node.x).toBeLessThan(800);
            expect(node.y).toBeGreaterThan(0);
            expect(node.y).toBeLessThan(560);
        }
    });

    it('alternates two rings when there are many links', () => {
        const layout = layoutExploreMap(12, 800, 600);
        const distance = (index: number) =>
            Math.hypot(
                layout.nodes[index].x - layout.centre.x,
                layout.nodes[index].y - layout.centre.y
            );
        expect(distance(1)).toBeLessThan(distance(0));
        expect(distance(3)).toBeLessThan(distance(2));
    });

    it('shrinks nodes on a small map', () => {
        expect(layoutExploreMap(8, 360, 360).scale).toBeLessThan(1);
        expect(layoutExploreMap(8, 900, 600).scale).toBe(1);
    });
});

describe('shortenExploreLabel', () => {
    it('keeps short labels and cuts long ones on a word', () => {
        expect(shortenExploreLabel('Arrival')).toBe('Arrival');
        expect(shortenExploreLabel('The Northern Route Returns Again')).toBe(
            'The Northern…'
        );
    });
});

import { EmbeddedMpvDockContent, planDock } from './embedded-mpv-dock-layout';

const LIVE: EmbeddedMpvDockContent = {
    live: true,
    fixedTransportButtons: 1,
    actions: ['subtitle', 'speed', 'fit', 'picture', 'aspect', 'record'],
};
const MOVIE: EmbeddedMpvDockContent = {
    live: false,
    fixedTransportButtons: 1,
    actions: ['audio', 'subtitle', 'speed', 'fit', 'picture', 'aspect'],
};
const EPISODE: EmbeddedMpvDockContent = { ...MOVIE, fixedTransportButtons: 3 };

describe('planDock', () => {
    it('keeps the full row until the player has been measured', () => {
        expect(planDock(0, MOVIE)).toEqual({
            compact: false,
            seekButtons: true,
            folded: [],
        });
    });

    it('keeps subtitles and recording inline beside the channel list', () => {
        const plan = planDock(497, LIVE);
        expect(plan.compact).toBe(true);
        expect(plan.seekButtons).toBe(false);
        expect(plan.folded).toEqual(['fit', 'picture', 'aspect']);
    });

    it('folds the seek buttons last', () => {
        expect(planDock(560, MOVIE)).toMatchObject({
            seekButtons: true,
            folded: ['speed', 'fit', 'picture', 'aspect'],
        });
        expect(planDock(360, MOVIE)).toEqual({
            compact: true,
            seekButtons: false,
            folded: MOVIE.actions,
        });
    });

    it('leaves the full row earlier when episodes add buttons', () => {
        expect(planDock(800, MOVIE).compact).toBe(false);
        expect(planDock(800, EPISODE).compact).toBe(true);
    });

    it.each([LIVE, MOVIE, EPISODE])(
        'never plans a row wider than the player (%#)',
        (content) => {
            for (let width = 440; width <= 1200; width += 1) {
                const plan = planDock(width, content);
                if (!plan.compact) {
                    continue;
                }
                const buttons =
                    content.fixedTransportButtons +
                    (plan.seekButtons ? 2 : 0) +
                    content.actions.length -
                    plan.folded.length +
                    (plan.folded.length > 0 ? 1 : 0) +
                    2;
                expect(40 + 130 + buttons * 44).toBeLessThanOrEqual(width);
            }
        }
    );
});

import { channelHiddenTest } from './channel-hidden-test';
import { setChannelsHidden } from './channel-visibility-edits';
import {
    emptyChannelVisibility,
    type ChannelVisibilityState,
} from './channel-visibility.model';
import {
    m3uChannelIdentity,
    NEW_CHANNEL_MS,
    refreshM3uChannelVisibility,
} from './m3u-channel-visibility';

const DAY = 24 * 60 * 60 * 1000;

const channel = (name: string, token = 'a', id = '', group = 'News') => ({
    name,
    url: `http://example.test/${encodeURIComponent(name)}?token=${token}`,
    group: { title: group },
    tvg: { id },
});

const hide = (item: ReturnType<typeof channel>) =>
    setChannelsHidden(
        emptyChannelVisibility(),
        [m3uChannelIdentity(item)],
        true,
        0
    );

const isHidden = (
    state: ChannelVisibilityState | undefined,
    item: ReturnType<typeof channel>
) => channelHiddenTest(state)?.(m3uChannelIdentity(item)) ?? false;

describe('refreshM3uChannelVisibility', () => {
    const one = channel('Orbit One', 'a', 'one');
    const two = channel('Orbit Two', 'a', 'two');

    it('tells separator rows with one address apart', () => {
        const rows = ['### NEWS ###', '### KIDS ###'].map((name) => ({
            name,
            url: 'http://example.test/none',
        }));
        expect(m3uChannelIdentity(rows[0]).key).not.toBe(
            m3uChannelIdentity(rows[1]).key
        );
    });

    it('stores nothing for a refresh that changed nothing', () => {
        expect(
            refreshM3uChannelVisibility(undefined, [one], [one], 1)
        ).toBeUndefined();
    });

    it('follows a channel whose token rotated', () => {
        const rotated = channel('Orbit One', 'b', 'one');
        const state = refreshM3uChannelVisibility(
            hide(one),
            [one, two],
            [rotated, channel('Orbit Two', 'b', 'two')],
            1
        );
        expect(isHidden(state, rotated)).toBe(true);
        expect(state?.added).toBeUndefined();
    });

    it('follows a renamed channel by its unique tvg-id only', () => {
        const renamed = channel('Orbit One HD', 'b', 'one');
        const state = refreshM3uChannelVisibility(
            hide(one),
            [one],
            [renamed],
            1
        );
        expect(isHidden(state, renamed)).toBe(true);

        const twins = [renamed, channel('Orbit One FHD', 'b', 'one')];
        const ambiguous = refreshM3uChannelVisibility(
            hide(one),
            [one],
            twins,
            1
        );
        expect(twins.some((item) => isHidden(ambiguous, item))).toBe(false);
    });

    it('follows the latest name when the original name is reused', () => {
        const renamed = channel('Demo B', 'b', 'one');
        const rotated = channel('Demo B', 'c', 'one');
        const replacement = channel(one.name, 'd', 'other');
        const first = refreshM3uChannelVisibility(
            hide(one),
            [one],
            [renamed],
            DAY
        );
        expect(isHidden(first, renamed)).toBe(true);
        const next = refreshM3uChannelVisibility(
            first,
            [renamed],
            [rotated, replacement],
            2 * DAY
        );
        expect(isHidden(next, rotated)).toBe(true);
        expect(isHidden(next, replacement)).toBe(false);
        expect(next?.entries[m3uChannelIdentity(rotated).key].at).toBe(0);
    });

    it.each([true, false])(
        'keeps the hidden group across duplicate rows and URL rotation (duplicate last: %s)',
        (duplicateLast) => {
            const original = channel('Demo A', 'a', '', 'Group A');
            const duplicate = channel('Demo A', 'a', '', 'Group B');
            const rows = duplicateLast
                ? [original, duplicate]
                : [duplicate, original];
            const same = refreshM3uChannelVisibility(
                hide(original),
                rows,
                rows,
                1
            );
            const rotated = channel('Demo A', 'b', '', 'Group A');
            const next = refreshM3uChannelVisibility(same, rows, [rotated], 2);
            expect(isHidden(next, rotated)).toBe(true);
        }
    );

    it('prefers the saved guide id when duplicates share a group', () => {
        const original = channel('Demo A', 'a', 'guide-a', 'Group A');
        const duplicate = channel('Demo A', 'a', 'guide-b', 'Group A');
        const rows = [original, duplicate];
        const same = refreshM3uChannelVisibility(hide(original), rows, rows, 1);
        const renamed = channel('Demo B', 'b', 'guide-a', 'Group A');
        const next = refreshM3uChannelVisibility(same, rows, [renamed], 2);
        expect(isHidden(next, renamed)).toBe(true);
    });

    it('keeps the saved guide id when a rotated address matches by group and name', () => {
        const original = channel('Demo A', 'a', 'guide-b');
        const rows = [
            channel('Demo A', 'b', 'guide-c'),
            channel('Demo A', 'b', 'guide-a'),
            channel('Demo A', 'b', 'guide-b'),
        ];
        const first = refreshM3uChannelVisibility(
            hide(original),
            [original],
            rows,
            1
        );
        const renamed = channel('Demo B', 'c', 'guide-b');
        const other = channel('Demo C', 'c', 'guide-c');
        const next = refreshM3uChannelVisibility(
            first,
            rows,
            [renamed, other],
            2
        );
        expect(isHidden(next, renamed)).toBe(true);
        expect(isHidden(next, other)).toBe(false);
    });

    it('keeps the saved group when a renamed duplicate matches by guide id', () => {
        const original = channel('Demo A', 'a', 'guide-a', 'Group B');
        const rows = [
            channel('Demo B', 'b', 'guide-a', 'Group A'),
            channel('Demo B', 'b', 'guide-a', 'Group B'),
        ];
        const first = refreshM3uChannelVisibility(
            hide(original),
            [original],
            rows,
            1
        );
        const rotated = channel('Demo B', 'c', '', 'Group B');
        const next = refreshM3uChannelVisibility(first, rows, [rotated], 2);
        expect(isHidden(next, rotated)).toBe(true);
    });

    it('updates hints even if only the group and guide id change', () => {
        const moved = {
            ...one,
            group: { title: 'Demo' },
            tvg: { id: 'moved' },
        };
        const first = refreshM3uChannelVisibility(hide(one), [one], [moved], 1);
        const renamed = { ...moved, name: 'Demo C' };
        const next = refreshM3uChannelVisibility(first, [moved], [renamed], 2);
        expect(isHidden(next, renamed)).toBe(true);
    });

    it('keeps a direct show decision over a moved hide decision', () => {
        const renamed = channel('Demo D', 'b', 'one');
        const state = setChannelsHidden(
            { ...hide(one), onlySelected: [renamed.group.title] },
            [m3uChannelIdentity(renamed)],
            false,
            DAY
        );
        const next = refreshM3uChannelVisibility(
            state,
            [one, renamed],
            [renamed],
            2 * DAY
        );
        expect(isHidden(next, renamed)).toBe(false);
    });

    it.each([89, 90, 91])(
        'checks expiry on return after %i days without an intervening refresh',
        (days) => {
            const gone = refreshM3uChannelVisibility(hide(one), [one], [], DAY);
            expect(gone?.entries[m3uChannelIdentity(one).key].goneAt).toBe(DAY);
            const back = refreshM3uChannelVisibility(
                gone,
                [],
                [one],
                DAY + days * DAY
            );
            expect(isHidden(back, one)).toBe(days < 90);
        }
    );

    it('keeps the original new-channel date when a token rotates', () => {
        const rotated = channel(two.name, 'b', 'two');
        const added = refreshM3uChannelVisibility(
            undefined,
            [one],
            [one, two],
            DAY
        );
        const next = refreshM3uChannelVisibility(
            added,
            [one, two],
            [one, rotated],
            2 * DAY
        );
        expect(next?.added).toEqual({ [m3uChannelIdentity(rotated).key]: DAY });
        const expired = refreshM3uChannelVisibility(
            next,
            [one, rotated],
            [one, two],
            DAY + NEW_CHANNEL_MS
        );
        expect(expired?.added).toBeUndefined();
    });

    it('does not move the new badge onto a surviving or ambiguous namesake', () => {
        const other = channel(two.name, 'b');
        const third = channel(two.name, 'c');
        const added = refreshM3uChannelVisibility(
            undefined,
            [one],
            [one, two],
            DAY
        );
        for (const [before, after] of [
            [
                [one, two, other],
                [one, other],
            ],
            [
                [one, two],
                [one, other, third],
            ],
            [
                [one, two],
                [{ ...two, group: { title: 'Demo' } }, other],
            ],
        ]) {
            const next = refreshM3uChannelVisibility(
                added,
                before,
                after,
                2 * DAY
            );
            expect(
                next?.added?.[m3uChannelIdentity(other).key]
            ).toBeUndefined();
        }
    });

    it('keeps a decision while its channel is gone, for 90 days', () => {
        const gone = refreshM3uChannelVisibility(
            hide(one),
            [one, two],
            [two],
            DAY
        );
        const back = refreshM3uChannelVisibility(
            gone,
            [two],
            [one, two],
            80 * DAY
        );
        expect(isHidden(back, one)).toBe(true);
        const [entry] = Object.values(back?.entries ?? {});
        expect(entry.goneAt).toBeUndefined();

        const pruned = refreshM3uChannelVisibility(
            gone,
            [two],
            [two],
            92 * DAY
        );
        expect(pruned?.entries).toEqual({});
    });

    it('remembers added channels for a week', () => {
        const added = refreshM3uChannelVisibility(
            undefined,
            [one],
            [one, two],
            DAY
        );
        const key = m3uChannelIdentity(two).key;
        expect(added?.added).toEqual({ [key]: DAY });
        const later = refreshM3uChannelVisibility(
            added,
            [one, two],
            [one, two],
            DAY + NEW_CHANNEL_MS
        );
        expect(later?.added).toBeUndefined();
    });
});

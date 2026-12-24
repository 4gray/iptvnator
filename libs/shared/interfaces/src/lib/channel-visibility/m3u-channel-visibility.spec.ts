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

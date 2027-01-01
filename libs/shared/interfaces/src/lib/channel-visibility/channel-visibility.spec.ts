import {
    channelHiddenTest,
    withoutHiddenChannels,
} from './channel-hidden-test';
import { compileChannelPattern } from './channel-pattern';
import {
    acceptNewCategory,
    addVisibilityRule,
    hideNewCategories,
    keepOnlySelected,
    removeVisibilityRule,
    setCategoryOnlySelected,
    setChannelsHidden,
} from './channel-visibility-edits';
import {
    emptyChannelVisibility,
    isChannelVisibilityState,
    type ChannelIdentity,
    type ChannelVisibilityState,
} from './channel-visibility.model';

const channel = (
    key: string,
    name = key,
    category = 'News'
): ChannelIdentity => ({ key, name, category });

const visible = (
    state: ChannelVisibilityState | undefined,
    channels: ChannelIdentity[]
) => withoutHiddenChannels(channels, state, (item) => item).map((c) => c.key);

const one = channel('1', 'Orbit One HD');
const two = channel('2', 'Orbit Two UHD');
const kids = channel('3', 'Comet Kids', 'Kids');
const all = [one, two, kids];

describe('compileChannelPattern', () => {
    it.each([
        ['uhd', 'Orbit Two UHD', true],
        ['uhd', 'Orbit One HD', false],
        ['uhd | kids', 'Comet Kids', true],
        ['orbit * hd', 'Orbit One HD', true],
        ['hd * orbit', 'Orbit One HD', false],
        ['re:\\+\\d$', 'Orbit One +2', true],
        ['re:\\+\\d$', 'Orbit +2 One', false],
        ['СИГНАЛ-07', 'Сигнал-07 HD', true],
        ['Xelo-01', 'Xélo-01 HD', false],
        ['Xélo-01', 'Xelo-01 HD', false],
        ['Xélo-01', 'Xe\u0301lo-01 HD', true],
        ['re:^Xelo-01', 'Xélo-01 HD', false],
    ])('%s on %s is %s', (pattern, name, expected) => {
        expect(compileChannelPattern(pattern)?.(name)).toBe(expected);
    });

    it.each(['', '  ', '|', ' * ', 're:', 're:(', '*|*'])(
        'has no test for %p',
        (pattern) => {
            expect(compileChannelPattern(pattern)).toBeNull();
        }
    );
});

describe('channel visibility', () => {
    it('skips the pass over the list while nothing is hidden', () => {
        expect(
            channelHiddenTest({
                ...emptyChannelVisibility(),
                separators: 'shown',
            })
        ).toBeNull();
        expect(withoutHiddenChannels(all, undefined, (item) => item)).toBe(all);
    });

    it('hides and shows channels', () => {
        const hidden = setChannelsHidden(
            emptyChannelVisibility(),
            [one],
            true,
            5
        );
        expect(visible(hidden, all)).toEqual(['2', '3']);
        const shown = setChannelsHidden(hidden, [one], false, 6);
        expect(shown.entries).toEqual({});
    });

    it('lets one channel be an exception from a rule', () => {
        const ruled = addVisibilityRule(emptyChannelVisibility(), {
            id: 'r',
            pattern: 'orbit',
        });
        expect(visible(ruled, all)).toEqual(['3']);
        const excepted = setChannelsHidden(ruled, [two], false, 1);
        expect(visible(excepted, all)).toEqual(['2', '3']);
        expect(visible(removeVisibilityRule(excepted, 'r'), all)).toHaveLength(
            3
        );
    });

    it('keeps only the selected channels and hides later ones there', () => {
        const state = keepOnlySelected(
            setChannelsHidden(emptyChannelVisibility(), [one], true, 1),
            all,
            new Set(['1']),
            2
        );
        const later = channel('9', 'Orbit Nine');
        expect(visible(state, [...all, later])).toEqual(['1', '3']);
    });

    it('changes nothing visible when a category switches its mode', () => {
        const start = setChannelsHidden(
            emptyChannelVisibility(),
            [one],
            true,
            1
        );
        const news = [one, two];
        const on = setCategoryOnlySelected(start, 'News', news, true, 2);
        expect(visible(on, all)).toEqual(['2', '3']);
        expect(visible(on, [channel('9')])).toEqual([]);
        const off = setCategoryOnlySelected(on, 'News', news, false, 3);
        expect(visible(off, all)).toEqual(['2', '3']);
        expect(visible(off, [channel('9')])).toEqual(['9']);
    });

    it('holds new categories back until one is accepted', () => {
        const state = hideNewCategories(emptyChannelVisibility(), ['News']);
        expect(visible(state, all)).toEqual(['1', '2']);
        expect(visible(acceptNewCategory(state, 'Kids'), all)).toHaveLength(3);
        expect(visible(hideNewCategories(state, null), all)).toHaveLength(3);
    });

    it('accepts only well-formed stored states', () => {
        const state = setChannelsHidden(
            emptyChannelVisibility(),
            [one],
            true,
            1
        );
        expect(
            isChannelVisibilityState(JSON.parse(JSON.stringify(state)))
        ).toBe(true);
        for (const broken of [
            null,
            [],
            { ...state, version: 2 },
            { ...state, entries: { a: { hidden: 'yes', at: 1 } } },
            { ...state, rules: [{ id: 'r' }] },
            { ...state, onlySelected: [1] },
            { ...state, added: { a: 'now' } },
        ])
            expect(isChannelVisibilityState(broken)).toBe(false);
    });
});

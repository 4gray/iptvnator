import { channelHiddenTest, isHiddenByDefault } from './channel-hidden-test';
import { isSeparatorChannelName } from './channel-separator';
import {
    hideSeparatorChannels,
    setChannelsHidden,
} from './channel-visibility-edits';
import {
    emptyChannelVisibility,
    isChannelVisibilityState,
} from './channel-visibility.model';

const channel = (name: string, key = name) => ({
    key,
    name,
    category: 'general',
});

describe('isSeparatorChannelName', () => {
    it.each([
        '###### AA - SAMPLE ######',
        '  === 4K ===  ',
        '*** SPORT ***',
        '----- News -----',
        '<<<< Kids >>>>',
        '[[[ Music ]]]',
        '●●● Regional ●●●',
        '##########',
        '---',
    ])('takes %s as a heading', (name) => {
        expect(isSeparatorChannelName(name)).toBe(true);
    });

    it.each([
        'Sample One HD',
        '',
        '#1 Hits',
        '## Sample ##',
        '### Sample',
        'Sample ###',
        '### Sample ##',
        '+++Kids TV',
        '--',
        '### Sample ===',
        '24/7 --- Sample ---',
    ])('keeps %s as a channel', (name) => {
        expect(isSeparatorChannelName(name)).toBe(false);
    });
});

describe('separator channels in the visibility state', () => {
    it('hides them in a source without any decision', () => {
        for (const state of [null, undefined, emptyChannelVisibility()]) {
            const isHidden = channelHiddenTest(state);
            expect(isHidden?.(channel('### SAMPLE ###'))).toBe(true);
            expect(isHidden?.(channel('Sample One'))).toBe(false);
        }
    });

    it('hides them next to rules and keeps a channel shown by hand', () => {
        const withRule = {
            ...emptyChannelVisibility(),
            rules: [{ id: 'r', pattern: 'two' }],
        };
        expect(channelHiddenTest(withRule)?.(channel('=== A ==='))).toBe(true);
        expect(channelHiddenTest(withRule)?.(channel('Sample Two'))).toBe(true);

        const shownByHand = setChannelsHidden(
            emptyChannelVisibility(),
            [channel('### SAMPLE ###')],
            false,
            1
        );
        expect(shownByHand.entries['### SAMPLE ###'].hidden).toBe(false);
        expect(
            channelHiddenTest(shownByHand)?.(channel('### SAMPLE ###'))
        ).toBe(false);
        expect(channelHiddenTest(shownByHand)?.(channel('*** B ***'))).toBe(
            true
        );
    });

    it('shows them again when the source keeps its separators', () => {
        const shown = hideSeparatorChannels(emptyChannelVisibility(), false);
        expect(shown.separators).toBe('shown');
        expect(isChannelVisibilityState(shown)).toBe(true);
        expect(channelHiddenTest(shown)).toBeNull();
        expect(isHiddenByDefault(shown)(channel('### SAMPLE ###'))).toBe(false);

        const hiddenAgain = hideSeparatorChannels(shown, true);
        expect('separators' in hiddenAgain).toBe(false);
        expect(channelHiddenTest(hiddenAgain)?.(channel('### S ###'))).toBe(
            true
        );
    });

    it('rejects an unknown separators value from a backup', () => {
        expect(
            isChannelVisibilityState({
                ...emptyChannelVisibility(),
                separators: 'maybe',
            })
        ).toBe(false);
    });
});

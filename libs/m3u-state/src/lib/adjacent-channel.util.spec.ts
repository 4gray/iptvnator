import { Channel } from '@iptvnator/shared/interfaces';
import { resolveAdjacentChannel } from './adjacent-channel.util';

const channel = (id: string) => ({ id, name: id, url: id }) as Channel;

describe('resolveAdjacentChannel', () => {
    const channels = [channel('a'), channel('b'), channel('c')];

    it('moves to the next and previous channel in the list', () => {
        expect(resolveAdjacentChannel(channels, channels[1], 'next')).toBe(
            channels[2]
        );
        expect(resolveAdjacentChannel(channels, channels[1], 'previous')).toBe(
            channels[0]
        );
    });

    it('stays on the active channel at either end of the list', () => {
        expect(resolveAdjacentChannel(channels, channels[2], 'next')).toBe(
            channels[2]
        );
        expect(resolveAdjacentChannel(channels, channels[0], 'previous')).toBe(
            channels[0]
        );
    });

    it('starts at the first channel when the active one is not in the list', () => {
        const outside = channel('x');
        expect(resolveAdjacentChannel(channels, outside, 'next')).toBe(
            channels[0]
        );
        expect(resolveAdjacentChannel(channels, undefined, 'next')).toBe(
            channels[0]
        );
        expect(resolveAdjacentChannel(channels, outside, 'previous')).toBe(
            outside
        );
    });
});

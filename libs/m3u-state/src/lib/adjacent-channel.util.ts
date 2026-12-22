import { Channel } from '@iptvnator/shared/interfaces';

/**
 * The channel next to the active one in the list. At either end of the list
 * playback stays on the active channel instead of losing it. Without an
 * active channel in the list, "next" starts at the first channel.
 */
export function resolveAdjacentChannel(
    channels: readonly Channel[],
    activeChannel: Channel | undefined,
    direction: 'next' | 'previous'
): Channel | undefined {
    const index = channels.findIndex(
        (channel) => channel.id === activeChannel?.id
    );
    if (index === -1 && direction === 'previous') return activeChannel;
    const adjacentIndex = direction === 'next' ? index + 1 : index - 1;
    return channels[adjacentIndex] ?? activeChannel;
}

import type { LiveChannelCopy } from '@iptvnator/shared/interfaces';

/**
 * A source can be named by its address, login and password included. The
 * sources menu and screenshots of it show only the host then.
 */
export function liveSourceLabel(name: string): string {
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(name.trim())) return name;
    try {
        return new URL(name.trim()).hostname || name;
    } catch {
        return name;
    }
}

/**
 * Order in which a search tries copies: sources that played since the layout
 * opened first, sources that failed last, the lookup's order otherwise
 * (surely the same channel before a similar name, another server first).
 */
export function orderLiveCopies(
    copies: readonly LiveChannelCopy[],
    health: ReadonlyMap<string, boolean>
): LiveChannelCopy[] {
    const rank = (copy: LiveChannelCopy) => {
        const played = health.get(copy.playlistId);
        return played === true ? 0 : played === false ? 2 : 1;
    };
    return copies
        .map((copy, index) => ({ copy, index }))
        .sort((a, b) => rank(a.copy) - rank(b.copy) || a.index - b.index)
        .map(({ copy }) => copy);
}

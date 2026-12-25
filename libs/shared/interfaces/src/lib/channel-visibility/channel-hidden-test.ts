import { compileChannelPattern } from './channel-pattern';
import type {
    ChannelIdentity,
    ChannelVisibilityState,
} from './channel-visibility.model';

export type ChannelHiddenTest = (channel: ChannelIdentity) => boolean;

/** Which decision hides a channel when it has no entry of its own. */
function createDefaultHiddenTest(
    state: ChannelVisibilityState
): ChannelHiddenTest | null {
    const rules = state.rules
        .map((rule) => compileChannelPattern(rule.pattern))
        .filter((matches) => matches !== null);
    const onlySelected = new Set(state.onlySelected);
    const known = state.knownCategories && new Set(state.knownCategories);
    if (rules.length === 0 && onlySelected.size === 0 && !known) return null;
    return ({ name, category }) =>
        onlySelected.has(category) ||
        (known !== undefined && !known.has(category)) ||
        rules.some((matches) => matches(name));
}

const tests = new WeakMap<ChannelVisibilityState, ChannelHiddenTest | null>();

/**
 * The one reading of the state: an entry decides for its channel, then the
 * rules, the "only selected" categories and the unseen ones. Null when the
 * state hides nothing, so a list can skip the pass over its channels.
 */
export function channelHiddenTest(
    state: ChannelVisibilityState | null | undefined
): ChannelHiddenTest | null {
    if (!state) return null;
    const cached = tests.get(state);
    if (cached !== undefined) return cached;
    const byDefault = createDefaultHiddenTest(state);
    const entries = new Map(Object.entries(state.entries));
    const hidesNothing =
        !byDefault && ![...entries.values()].some((entry) => entry.hidden);
    const test: ChannelHiddenTest | null = hidesNothing
        ? null
        : (channel) =>
              entries.get(channel.key)?.hidden ?? byDefault?.(channel) ?? false;
    tests.set(state, test);
    return test;
}

/** `channels` without the hidden ones; the same array when none is hidden. */
export function withoutHiddenChannels<T>(
    channels: T[],
    state: ChannelVisibilityState | null | undefined,
    identify: (channel: T) => ChannelIdentity
): T[] {
    const isHidden = channelHiddenTest(state);
    return isHidden
        ? channels.filter((channel) => !isHidden(identify(channel)))
        : channels;
}

/** Whether a category the source did not have before stays hidden. */
export function isUnseenCategoryHidden(
    state: ChannelVisibilityState | null | undefined,
    category: string
): boolean {
    return (
        !!state?.knownCategories && !state.knownCategories.includes(category)
    );
}

/** Whether a channel without its own entry would be hidden. */
export function isHiddenByDefault(
    state: ChannelVisibilityState
): ChannelHiddenTest {
    return createDefaultHiddenTest(state) ?? (() => false);
}

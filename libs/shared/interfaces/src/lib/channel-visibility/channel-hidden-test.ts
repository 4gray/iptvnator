import { compileChannelPattern } from './channel-pattern';
import { isSeparatorChannelName } from './channel-separator';
import type {
    ChannelIdentity,
    ChannelVisibilityState,
} from './channel-visibility.model';

export type ChannelHiddenTest = (channel: ChannelIdentity) => boolean;

/** What a source without any decision hides: the provider's headings. */
const hidesSeparator: ChannelHiddenTest = ({ name }) =>
    isSeparatorChannelName(name);

/** Which decision hides a channel when it has no entry of its own. */
function createDefaultHiddenTest(
    state: ChannelVisibilityState
): ChannelHiddenTest | null {
    const rules = state.rules
        .map((rule) => compileChannelPattern(rule.pattern))
        .filter((matches) => matches !== null);
    const onlySelected = new Set(state.onlySelected);
    const known = state.knownCategories && new Set(state.knownCategories);
    const separators = state.separators !== 'shown';
    if (rules.length === 0 && onlySelected.size === 0 && !known)
        return separators ? hidesSeparator : null;
    return ({ name, category }) =>
        (separators && isSeparatorChannelName(name)) ||
        onlySelected.has(category) ||
        (known !== undefined && !known.has(category)) ||
        rules.some((matches) => matches(name));
}

const tests = new WeakMap<ChannelVisibilityState, ChannelHiddenTest | null>();

/**
 * The one reading of the state: an entry decides for its channel, then the
 * separator names, the rules, the "only selected" categories and the unseen
 * ones. A source without a state hides the separators. Null when the state
 * hides nothing, so a list can skip the pass over its channels.
 */
export function channelHiddenTest(
    state: ChannelVisibilityState | null | undefined
): ChannelHiddenTest | null {
    if (!state) return hidesSeparator;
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
    if (!isHidden) return channels;
    const visible = channels.filter((channel) => !isHidden(identify(channel)));
    return visible.length === channels.length ? channels : visible;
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

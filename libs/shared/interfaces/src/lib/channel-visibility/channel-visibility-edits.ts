import { channelHiddenTest, isHiddenByDefault } from './channel-hidden-test';
import type {
    ChannelIdentity,
    ChannelVisibilityEntry,
    ChannelVisibilityRule,
    ChannelVisibilityState,
} from './channel-visibility.model';

type State = ChannelVisibilityState;

function createEntry(
    channel: ChannelIdentity,
    hidden: boolean,
    at: number
): ChannelVisibilityEntry {
    const { name, category, tvgId } = channel;
    return { hidden, at, name, category, ...(tvgId ? { tvgId } : {}) };
}

/** Hides or shows channels. Showing one a rule hides keeps an exception. */
export function setChannelsHidden(
    state: State,
    channels: readonly ChannelIdentity[],
    hidden: boolean,
    at: number
): State {
    const entries = { ...state.entries };
    const byDefault = isHiddenByDefault(state);
    for (const channel of channels) {
        if (hidden || byDefault(channel))
            entries[channel.key] = createEntry(channel, hidden, at);
        else delete entries[channel.key];
    }
    return { ...state, entries };
}

/**
 * Leaves only `selected` visible in the categories it touches and switches
 * those to "only selected", so channels a refresh adds stay hidden there.
 */
export function keepOnlySelected(
    state: State,
    channels: readonly ChannelIdentity[],
    selected: ReadonlySet<string>,
    at: number
): State {
    const categories = new Set(
        channels
            .filter((channel) => selected.has(channel.key))
            .map((channel) => channel.category)
    );
    const entries = { ...state.entries };
    for (const channel of channels) {
        if (!categories.has(channel.category)) continue;
        if (selected.has(channel.key))
            entries[channel.key] = createEntry(channel, false, at);
        else delete entries[channel.key];
    }
    return {
        ...state,
        entries,
        onlySelected: [...new Set([...state.onlySelected, ...categories])],
    };
}

/**
 * Switches what a category does with channels a refresh adds. `channels` are
 * the ones it has now: each stays as it is.
 */
export function setCategoryOnlySelected(
    state: State,
    category: string,
    channels: readonly ChannelIdentity[],
    onlySelected: boolean,
    at: number
): State {
    const others = state.onlySelected.filter((key) => key !== category);
    const next: State = {
        ...state,
        entries: { ...state.entries },
        onlySelected: onlySelected ? [...others, category] : others,
    };
    const wasHidden = channelHiddenTest(state);
    const byDefault = isHiddenByDefault(next);
    for (const channel of channels) {
        const hidden = wasHidden?.(channel) ?? false;
        if (hidden === byDefault(channel)) delete next.entries[channel.key];
        else next.entries[channel.key] = createEntry(channel, hidden, at);
    }
    return next;
}

export function addVisibilityRule(
    state: State,
    rule: ChannelVisibilityRule
): State {
    return { ...state, rules: [...state.rules, rule] };
}

export function removeVisibilityRule(state: State, ruleId: string): State {
    return {
        ...state,
        rules: state.rules.filter((rule) => rule.id !== ruleId),
    };
}

/** `categories` are the source's current ones; null shows new ones again. */
export function hideNewCategories(
    state: State,
    categories: readonly string[] | null
): State {
    const { knownCategories: _previous, ...rest } = state;
    return categories ? { ...rest, knownCategories: [...categories] } : rest;
}

/** Shows a category that arrived while new ones stay hidden. */
export function acceptNewCategory(state: State, category: string): State {
    return !state.knownCategories || state.knownCategories.includes(category)
        ? state
        : {
              ...state,
              knownCategories: [...state.knownCategories, category],
          };
}

/** Whether the provider's headings ("### SPORT ###") stay out of the lists. */
export function hideSeparatorChannels(state: State, hide: boolean): State {
    const { separators: _previous, ...rest } = state;
    return hide ? rest : { ...rest, separators: 'shown' };
}

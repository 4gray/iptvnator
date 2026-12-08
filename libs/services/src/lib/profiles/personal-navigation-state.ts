import { activePersonalScope } from './active-scope';

/** Personal collection handoffs in browser history keep the profile that created them. */
export function ownPersonalNavigationState(
    state: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
    if (!state) return state;
    const next = { ...state };
    const scope = activePersonalScope();
    if (scope === 'shared') delete next['personalScope'];
    else next['personalScope'] = scope;
    return next;
}

/** Legacy unstamped entries belong to Default; foreign detail/resume snapshots never restore. */
export function currentPersonalNavigationState(state: unknown): unknown {
    const record =
        state && typeof state === 'object'
            ? (state as Record<string, unknown>)
            : null;
    return (record?.['personalScope'] ?? 'shared') === activePersonalScope()
        ? state
        : null;
}

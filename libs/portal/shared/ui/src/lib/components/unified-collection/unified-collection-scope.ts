import {
    computed,
    DestroyRef,
    ElementRef,
    inject,
    linkedSignal,
    Signal,
    WritableSignal,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import {
    CollectionScope,
    focusIfFocusLost,
    queryParamSignal,
    routeParamSignal,
    ScopeToggleService,
} from '@iptvnator/portal/shared/util';

export interface CollectionScopeState {
    /** The toggle's value, even where the toggle itself is not offered. */
    readonly scope: WritableSignal<CollectionScope>;
    /** Only a playlist-bound collection can narrow to one playlist. */
    readonly showToggle: Signal<boolean>;
    /** The scope to load with: `all` wherever the toggle is absent. */
    readonly effective: Signal<CollectionScope>;
    /** The user picked a scope; remember it for the next visit. */
    select(value: CollectionScope): void;
}

/**
 * "This playlist" vs "All playlists" for a collection. The value is taken
 * from the first source that states one — the `scope` query param, the
 * history entry the user came back to, the route's own default — and falls
 * back to what this collection was last left on. Must run in an injection
 * context (the hosting component's field initializer or constructor).
 */
export function createCollectionScopeState(options: {
    /** Keys the persisted scope: favorites and recent are remembered apart. */
    scopeKey: Signal<string>;
    playlistId: Signal<string | undefined>;
    defaultScope: Signal<CollectionScope | undefined>;
    historyScope: Signal<CollectionScope | undefined>;
}): CollectionScopeState {
    const route = inject(ActivatedRoute);
    const scopeService = inject(ScopeToggleService);
    const host = inject<ElementRef<HTMLElement>>(ElementRef, {
        optional: true,
    })?.nativeElement;
    const queryScope = queryParamSignal<CollectionScope | null>(
        route,
        'scope',
        (value) => (value === 'all' || value === 'playlist' ? value : null)
    );
    const persistedScope = computed(() =>
        scopeService.getScope(options.scopeKey())()
    );
    const showToggle = computed(() => Boolean(options.playlistId()));

    const scope = linkedSignal<CollectionScope>(() => {
        if (!showToggle()) {
            return 'all';
        }

        return (
            queryScope() ??
            options.historyScope() ??
            options.defaultScope() ??
            persistedScope()
        );
    });

    // The scope's items load after the click; an empty "This playlist" then
    // moves the header out of the live rail and drops the focused toggle, and
    // leaving it removes the empty state whose action was focused. Until focus
    // moves on, hand it to the selected toggle.
    // Watched through the DOM, not a render hook: a hook here would pull more
    // of the framework into the startup bundle.
    let origin: Element | null = null;
    let observer: MutationObserver | undefined;
    const stop = (): void => {
        origin = null;
        observer?.disconnect();
        observer = undefined;
    };
    inject(DestroyRef).onDestroy(stop);
    const settleScopeFocus = (root: HTMLElement): void => {
        const active = document.activeElement;
        if (origin?.isConnected) {
            if (!origin.contains(active)) stop();
            return;
        }
        // Focus already went somewhere on purpose.
        if (active && active !== document.body) return stop();
        // By value: the toggle may not have marked itself checked yet. A
        // reload can show the loading header first; wait for the real toggle.
        const target = root.querySelector<HTMLElement>(
            `.scope-toggle [value="${scope()}"] button`
        );
        if (!target) return;
        stop();
        focusIfFocusLost(target);
    };
    const keepScopeFocus = (group: Element, root: HTMLElement): void => {
        origin = group;
        observer ??= new MutationObserver(() => settleScopeFocus(root));
        observer.observe(root, { childList: true, subtree: true });
    };

    return {
        scope,
        showToggle,
        effective: computed(() => (showToggle() ? scope() : 'all')),
        select(value: CollectionScope): void {
            if (!showToggle()) {
                return;
            }

            // The toggle itself, or the empty state's "All playlists" action.
            const group = host?.ownerDocument.activeElement?.closest(
                '.scope-toggle, [data-scope-focus-origin]'
            );
            scope.set(value);
            scopeService.setScope(options.scopeKey(), value);
            if (host && group && host.contains(group)) {
                keepScopeFocus(group, host);
            }
        },
    };
}

/** Resolve collection ownership from its explicit source or the routed portal. */
export function injectCollectionPlaylistId(
    explicit: Signal<string | undefined>
) {
    const routed = routeParamSignal(
        inject(ActivatedRoute),
        'id',
        (value) => value ?? undefined
    );
    return computed(() => explicit() ?? routed());
}

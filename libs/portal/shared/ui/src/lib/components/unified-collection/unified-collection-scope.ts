import {
    computed,
    DestroyRef,
    ElementRef,
    inject,
    linkedSignal,
    Signal,
    untracked,
    WritableSignal,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import {
    CollectionScope,
    focusIfFocusLost,
    queryParamSignal,
    routeParamSignal,
} from '@iptvnator/portal/shared/util';
import { SettingsStore } from '@iptvnator/services';

export interface CollectionScopeState {
    /** The scope in use, even where the collection is not source-bound. */
    readonly scope: WritableSignal<CollectionScope>;
    /** Only a source-bound collection can narrow to that one source. */
    readonly showToggle: Signal<boolean>;
    /** Whether the header shows "This source / All sources" (Settings). */
    readonly switchVisible: Signal<boolean>;
    readonly pendingDefault: WritableSignal<boolean>;
    /** The scope to load with: `all` wherever no source is open. */
    readonly effective: Signal<CollectionScope>;
    /**
     * Widen or narrow this visit, as the empty "This source" state does.
     * The default stays the Settings choice.
     */
    select(value: CollectionScope): void;
}

/**
 * "This source" vs "All sources" for a collection. Settings (General >
 * Favorites and history) either puts a "This source / All sources" switch in
 * the header, the default, or always shows every source. The `scope` query
 * param wins either way; the switch then starts on the history entry the user
 * came back to, else the route's default, else the open source.
 * Must run in an injection context (the hosting component's field
 * initializer or constructor).
 */
export function createCollectionScopeState(options: {
    playlistId: Signal<string | undefined>;
    /** The route's starting point for the switch. */
    defaultScope: Signal<CollectionScope | undefined>;
    historyScope: Signal<CollectionScope | undefined>;
}): CollectionScopeState {
    const route = inject(ActivatedRoute);
    const settings = inject(SettingsStore);
    const host = inject<ElementRef<HTMLElement>>(ElementRef, {
        optional: true,
    })?.nativeElement;
    const queryScope = queryParamSignal<CollectionScope | null>(
        route,
        'scope',
        (value) => (value === 'all' || value === 'playlist' ? value : null)
    );
    const switchable = computed(() => settings.collectionScope?.() !== 'all');
    const showToggle = computed(() => Boolean(options.playlistId()));

    // History sync writes the active scope back on first render. Only the
    // state we arrived with should override the default for this visit.
    const pendingDefault = linkedSignal<string | undefined, boolean>({
        source: options.playlistId,
        computation: (id, previous) =>
            !!id &&
            !untracked(queryScope) &&
            (!!previous || !untracked(options.historyScope)),
    });

    const scope = linkedSignal<CollectionScope>(() => {
        if (!showToggle()) {
            return 'all';
        }

        return (
            queryScope() ??
            (switchable()
                ? (options.historyScope() ??
                  options.defaultScope() ??
                  'playlist')
                : 'all')
        );
    });

    // Widening an empty "This source" removes the empty state whose action
    // had focus. Until focus moves on, hand it to the header switch, else the
    // selected content tab, else the page menu.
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
        // A reload can show the loading header first; wait for the real one.
        const target =
            root.querySelector<HTMLElement>(
                `.scope-toggle [value="${scope()}"] button`
            ) ??
            root.querySelector<HTMLElement>(
                '.collection-header-toggles:not([inert]) .mat-button-toggle-checked button'
            ) ??
            root.querySelector<HTMLElement>(
                '[data-test-id="collection-more-actions"]'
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
        pendingDefault,
        showToggle,
        switchVisible: computed(() => showToggle() && switchable()),
        effective: computed(() => (showToggle() ? scope() : 'all')),
        select(value: CollectionScope): void {
            if (!showToggle()) {
                return;
            }

            const group = host?.ownerDocument.activeElement?.closest(
                '[data-scope-focus-origin]'
            );
            pendingDefault.set(false);
            scope.set(value);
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

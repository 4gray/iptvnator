import {
    afterNextRender,
    effect,
    type Injector,
    type Signal,
    type WritableSignal,
} from '@angular/core';
import type { SportsAir, SportsViewMemory } from '@iptvnator/shared/interfaces';
import type { SportsSectionKind } from './sports-view.model';

/** The view's own state that outlives a visit. */
interface SportsViewSignals {
    sport: WritableSignal<string>;
    league: WritableSignal<string>;
    air: WritableSignal<SportsAir | ''>;
    mineOnly: WritableSignal<boolean>;
    opened: WritableSignal<readonly SportsSectionKind[]>;
    details: WritableSignal<boolean>;
    selectedId: WritableSignal<string | null>;
}

/** Puts back what the last visit left. */
export function restoreSportsView(
    memory: SportsViewMemory,
    view: SportsViewSignals
): void {
    view.sport.set(memory.sport);
    view.league.set(memory.league);
    view.air.set(memory.air);
    view.mineOnly.set(memory.mineOnly);
    view.opened.set(memory.opened as SportsSectionKind[]);
    view.details.set(memory.details);
    view.selectedId.set(memory.selectedId);
}

/**
 * Puts the list back where it was, once: the placeholders shown before the
 * first answer are a list of their own and must not use the position up.
 */
export function restoreListPosition(
    top: number,
    ready: Signal<boolean>,
    list: () => HTMLElement | null,
    injector: Injector
): void {
    if (!top) return;
    const waiting = effect(
        () => {
            if (!ready()) return;
            waiting.destroy();
            afterNextRender(() => list()?.scrollTo({ top }), { injector });
        },
        { injector }
    );
}

/** Writes the current state down for the next visit. */
export function saveSportsView(
    memory: SportsViewMemory,
    view: SportsViewSignals
): void {
    memory.sport = view.sport();
    memory.league = view.league();
    memory.air = view.air();
    memory.mineOnly = view.mineOnly();
    memory.opened = view.opened();
    memory.details = view.details();
    memory.selectedId = view.selectedId();
}

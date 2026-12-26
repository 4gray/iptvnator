import type { EpgProgram } from '@iptvnator/shared/interfaces';

/** What a channel row itself can do, offered first in the menu it asks for. */
export interface ChannelRowMenuActions {
    /** The programme on air in the row; none hides its menu row. */
    readonly programme: EpgProgram | null;
    readonly favorite: {
        readonly active: boolean;
        toggle(event: MouseEvent): void;
    } | null;
}

/**
 * Keyed by the event that asks for the menu. Every channel list hands that
 * event from the row to its menu unchanged, so the lists need not repeat what
 * the row already knows.
 */
const actionsByEvent = new WeakMap<object, ChannelRowMenuActions>();

export function offerRowMenuActions(
    event: MouseEvent,
    actions: ChannelRowMenuActions
): void {
    actionsByEvent.set(event, actions);
}

export function rowMenuActionsOf(event: object): ChannelRowMenuActions | null {
    return actionsByEvent.get(event) ?? null;
}

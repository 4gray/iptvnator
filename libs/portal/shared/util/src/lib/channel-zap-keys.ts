import { isCouchModeActive } from '@iptvnator/shared/interfaces';
import { isTypingInInput } from './keyboard';
import { RemoteChannelDirection } from './remote-channel-navigation';

/** A dialog or menu owns the keystrokes of its focused controls. */
export function isInsideOverlaySurface(event: Event): boolean {
    return event
        .composedPath()
        .some(
            (target) =>
                target instanceof Element &&
                target.matches(
                    '.cdk-overlay-pane, [role="menu"], [role="dialog"]'
                )
        );
}

/**
 * True when a focused row of a scrollable list (the sidebar's virtual list, a
 * menu) keeps the browser's native paging.
 */
function isInsideScrollableRegion(
    target: EventTarget | null,
    boundary: HTMLElement
): boolean {
    let element = target instanceof HTMLElement ? target : null;
    while (element && element !== boundary && element !== document.body) {
        const { overflowY } = getComputedStyle(element);
        if (
            (overflowY === 'auto' || overflowY === 'scroll') &&
            element.scrollHeight > element.clientHeight
        ) {
            return true;
        }
        element = element.parentElement;
    }
    return false;
}

/**
 * The channel step a PageUp/PageDown press asks a live view for, the way a
 * remote's channel keys do: `up` is the previous channel of the list, `down`
 * the next one. Null when the key belongs to something else: another handler, a
 * text field, a dialog or menu, a scrollable region, a modifier shortcut, or a
 * view that is inert behind a drawer. In couch mode they are a remote's channel
 * keys, so a focused list does not keep them for paging.
 *
 * `boundary` is the host element of the live view.
 */
export function getChannelZapDirection(
    event: KeyboardEvent,
    boundary: HTMLElement
): RemoteChannelDirection | null {
    if (event.key !== 'PageUp' && event.key !== 'PageDown') {
        return null;
    }
    if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isTypingInInput(event) ||
        boundary.closest('[inert]') ||
        isInsideOverlaySurface(event) ||
        (!isCouchModeActive(boundary.ownerDocument) &&
            isInsideScrollableRegion(event.target, boundary))
    ) {
        return null;
    }
    return event.key === 'PageUp' ? 'up' : 'down';
}

/**
 * Class on `<html>` while the desktop couch mode (remote-control navigation) is
 * running.
 */
export const COUCH_MODE_CLASS = 'couch-mode';

/**
 * Typed channel number = position in the live list + this offset, until the
 * setting says otherwise.
 */
export const DEFAULT_COUCH_CHANNEL_OFFSET = -1;

/**
 * Cancelable `document` event raised before the workspace runs a platform Back
 * gesture. A listener that prevents it has handled Back itself.
 */
export const BACK_REQUEST_EVENT = 'iptvnator:back-request';

export function isCouchModeActive(doc: Document = document): boolean {
    return doc.documentElement.classList.contains(COUCH_MODE_CLASS);
}

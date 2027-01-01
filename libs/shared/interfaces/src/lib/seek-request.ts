/**
 * Cancelable `document` event asking for a relative jump without a key press,
 * such as a remote's skip. The player that owns the keyboard shortcuts takes it
 * when its content can seek, and prevents it.
 */
export const SEEK_REQUEST_EVENT = 'iptvnator:seek-request';

export type SeekRequestEvent = CustomEvent<{ seconds: number }>;

/**
 * What the couch mode asks the live view to tune: a channel number (a position
 * in the list, from 1), or a count of channel key presses (positive is next).
 */
export type CouchChannelRequest = { number: number } | { step: number };

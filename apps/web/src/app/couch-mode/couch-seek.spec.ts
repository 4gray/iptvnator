import {
    SEEK_REQUEST_EVENT,
    type SeekRequestEvent,
} from '@iptvnator/shared/interfaces';
import { requestSeek } from './couch-seek';

describe('requestSeek', () => {
    it('asks the players for one cancelable relative jump', () => {
        const requests: SeekRequestEvent[] = [];
        const listener = (event: Event) =>
            requests.push(event as SeekRequestEvent);
        document.addEventListener(SEEK_REQUEST_EVENT, listener);

        requestSeek(document, -600);

        expect(requests.map((event) => event.detail.seconds)).toEqual([-600]);
        expect(requests[0].cancelable).toBe(true);
        document.removeEventListener(SEEK_REQUEST_EVENT, listener);
    });
});

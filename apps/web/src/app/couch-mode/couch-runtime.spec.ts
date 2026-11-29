import { BACK_REQUEST_EVENT } from '@iptvnator/shared/interfaces';
import { startCouchRuntime } from './couch-runtime';

describe('startCouchRuntime', () => {
    const tvBack = jest.fn(() => true);

    beforeEach(() => {
        Reflect.set(window, '__tvShell', { back: tvBack });
        document.body.innerHTML =
            '<div class="cdk-overlay-pane"><div role="menu"></div></div>';
    });

    afterEach(() => {
        Reflect.deleteProperty(window, '__tvShell');
        document.body.innerHTML = '';
    });

    const back = () =>
        document.dispatchEvent(
            new Event(BACK_REQUEST_EVENT, { cancelable: true })
        );

    it('connects the remote keys to the TV layer until stopped', () => {
        const stop = startCouchRuntime(document);

        expect(back()).toBe(false);
        expect(tvBack).toHaveBeenCalledTimes(1);

        stop();
        expect(back()).toBe(true);
        expect(tvBack).toHaveBeenCalledTimes(1);
    });
});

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

    it('leaves the selection in a menu open above a film page', async () => {
        jest.useFakeTimers();
        const stop = startCouchRuntime(document);
        const open = async () => {
            await Promise.resolve();
            jest.advanceTimersByTime(60);
        };

        document.body.insertAdjacentHTML(
            'beforeend',
            `<app-portal-detail-shell><app-detail-action-button>
                <button class="play-btn">Play</button>
            </app-detail-action-button></app-portal-detail-shell>`
        );
        await open();
        expect(document.activeElement).toBe(document.body);

        document.querySelector('.cdk-overlay-pane')?.remove();
        await open();
        expect(document.activeElement?.className).toBe('play-btn');

        stop();
        jest.useRealTimers();
    });
});

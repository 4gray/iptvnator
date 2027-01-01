import { BACK_REQUEST_EVENT } from '@iptvnator/shared/interfaces';
import { startCouchRuntime } from './couch-runtime';
import { VOICE_TIMINGS } from './couch-voice';

const options = (offset = 0) => ({
    channelOffset: () => offset,
    resumeLastChannel: false,
});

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
        const stop = startCouchRuntime(document, options());

        expect(back()).toBe(false);
        expect(tvBack).toHaveBeenCalledTimes(1);

        stop();
        expect(back()).toBe(true);
        expect(tvBack).toHaveBeenCalledTimes(1);
    });

    it('asks the application for the channel typed, with the offset', () => {
        const tuneCouchChannel = jest.fn();
        Reflect.set(window, 'electron', { tuneCouchChannel });
        document.body.innerHTML =
            '<app-live-stream-layout></app-live-stream-layout><button id="row">row</button>';
        const stop = startCouchRuntime(document, options(-1));
        const press = (key: string, code = '') =>
            document.getElementById('row')?.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key,
                    code,
                    bubbles: true,
                    cancelable: true,
                })
            );

        press('(', 'Digit5');
        press('Enter');

        expect(tuneCouchChannel).toHaveBeenCalledWith({ number: 6 });
        stop();
        Reflect.deleteProperty(window, 'electron');
    });

    it('takes the Home key the application reserved, until stopped', () => {
        let home: (() => void) | undefined;
        const unsubscribe = jest.fn();
        const setCouchModeActive = jest.fn();
        Reflect.set(window, 'electron', {
            setCouchModeActive,
            onCouchHomePressed: (callback: () => void) => {
                home = callback;
                return unsubscribe;
            },
        });
        document.body.innerHTML =
            '<nav class="app-rail"><a class="portal-rail-link" href="#live">Live</a></nav>';

        const stop = startCouchRuntime(document, options());
        home?.();

        expect(document.activeElement?.className).toContain('portal-rail-link');
        expect(setCouchModeActive.mock.calls).toEqual([[true]]);
        stop();
        expect(unsubscribe).toHaveBeenCalled();
        expect(setCouchModeActive).toHaveBeenLastCalledWith(false);
        Reflect.deleteProperty(window, 'electron');
    });

    it('searches by voice when the voice button is pressed', async () => {
        jest.useFakeTimers();
        let voice: (() => void) | undefined;
        const unsubscribe = jest.fn();
        const startCouchDictation = jest.fn();
        Reflect.set(window, 'electron', {
            startCouchDictation,
            onCouchVoicePressed: (callback: () => void) => {
                voice = callback;
                return unsubscribe;
            },
        });
        const stop = startCouchRuntime(document, {
            ...options(),
            resumeLastChannel: true,
        });

        voice?.();
        await jest.advanceTimersByTimeAsync(VOICE_TIMINGS.searchMs);

        expect(startCouchDictation).toHaveBeenCalledTimes(1);
        stop();
        expect(unsubscribe).toHaveBeenCalled();
        Reflect.deleteProperty(window, 'electron');
        jest.useRealTimers();
    });

    it.each(['the page', 'the application'])(
        'lets Home from %s leave Play on a film page',
        async (source) => {
            jest.useFakeTimers();
            let home: (() => void) | undefined;
            Reflect.set(window, 'electron', {
                onCouchHomePressed: (callback: () => void) => {
                    home = callback;
                    return () => undefined;
                },
            });
            document.body.innerHTML = `
                <nav class="app-rail"><a class="portal-rail-link" href="#films">Films</a></nav>
                <app-portal-detail-shell><app-detail-action-button>
                    <button class="play-btn">Play</button>
                </app-detail-action-button></app-portal-detail-shell>`;
            const stop = startCouchRuntime(document, options());
            await jest.advanceTimersByTimeAsync(100);
            expect(document.activeElement?.className).toBe('play-btn');

            if (source === 'the application') home?.();
            else {
                document.activeElement?.dispatchEvent(
                    new KeyboardEvent('keydown', {
                        key: 'BrowserHome',
                        bubbles: true,
                        cancelable: true,
                    })
                );
            }
            const chosen = document.activeElement;
            await jest.advanceTimersByTimeAsync(500);

            expect(chosen?.className).not.toBe('play-btn');
            expect(document.activeElement).toBe(chosen);
            stop();
            Reflect.deleteProperty(window, 'electron');
            jest.useRealTimers();
        }
    );

    it('leaves the selection in a menu open above a film page', async () => {
        jest.useFakeTimers();
        const stop = startCouchRuntime(document, options());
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

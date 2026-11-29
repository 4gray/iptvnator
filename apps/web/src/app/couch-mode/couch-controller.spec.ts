import { BACK_REQUEST_EVENT } from '@iptvnator/shared/interfaces';
import { COUCH_TIMINGS, CouchController } from './couch-controller';
import { CouchSelection } from './couch-selection';

describe('CouchController', () => {
    let controller: CouchController;
    let selection: CouchSelection;
    let seekBy: jest.Mock;
    let tvBack: jest.Mock;
    let fullscreen: Element | null;
    let exitFullscreen: jest.Mock;
    let fullscreenClicks: jest.Mock;

    const element = <T extends HTMLElement = HTMLElement>(selector: string) =>
        document.querySelector<T>(selector) as T;
    const channel = () => element('#second');
    const picture = () => element('.embedded-mpv-player__viewport');

    beforeEach(() => {
        jest.useFakeTimers();
        document.body.innerHTML = `
            <nav class="app-rail">
                <a class="portal-rail-link" href="#live" aria-current="page">Live</a>
            </nav>
            <div id="live-channels">
                <div class="channel-list-item active">
                    <button class="channel-content" id="first">One</button>
                </div>
                <button class="channel-content" id="second">Two</button>
            </div>
            <app-embedded-mpv-player>
                <div class="embedded-mpv-player__viewport"></div>
                <button id="pause">pause</button>
                <button data-player-fullscreen-toggle id="toggle">full</button>
            </app-embedded-mpv-player>
            <input id="search" />
        `;
        fullscreen = null;
        exitFullscreen = jest.fn(async () => {
            fullscreen = null;
        });
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            get: () => fullscreen,
        });
        Object.defineProperty(document, 'exitFullscreen', {
            configurable: true,
            value: exitFullscreen,
        });
        fullscreenClicks = jest.fn();
        element('#toggle').addEventListener('click', fullscreenClicks);

        selection = new CouchSelection(document);
        seekBy = jest.fn();
        tvBack = jest.fn(() => true);
        controller = new CouchController(document, selection, seekBy, () => ({
            back: tvBack,
        }));
        controller.attach();
    });

    afterEach(() => {
        controller.detach();
        jest.useRealTimers();
        document.body.innerHTML = '';
    });

    function press(
        key: string,
        init: KeyboardEventInit = {},
        target: Element = document.activeElement ?? document.body
    ) {
        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
            ...init,
        });
        target.dispatchEvent(event);
        return event;
    }

    /** A Home press far enough from the previous one to count alone. */
    function home() {
        jest.advanceTimersByTime(COUCH_TIMINGS.homeDoublePressMs + 1);
        return press('BrowserHome');
    }

    describe('Home', () => {
        it('goes to the picture and back to the item left', () => {
            channel().focus();

            expect(home().defaultPrevented).toBe(true);
            expect(document.activeElement).toBe(picture());

            home();
            expect(document.activeElement).toBe(channel());
        });

        it('goes to the section icon when pressed twice quickly', () => {
            channel().focus();

            home();
            press('BrowserHome');

            expect(document.activeElement).toBe(element('.portal-rail-link'));
        });

        it('goes to the section icon when nothing is playing', () => {
            element('app-embedded-mpv-player').remove();
            channel().focus();

            home();

            expect(document.activeElement).toBe(element('.portal-rail-link'));
        });

        it('is Ctrl+Home on a keyboard, but not inside a text field', () => {
            channel().focus();
            jest.advanceTimersByTime(1000);
            press('Home', { ctrlKey: true });
            expect(document.activeElement).toBe(picture());

            element('#search').focus();
            expect(press('Home', { ctrlKey: true }).defaultPrevented).toBe(
                false
            );
        });

        it('leaves fullscreen first and returns to the list', async () => {
            channel().focus();
            home();
            fullscreen = element('app-embedded-mpv-player');

            home();
            await Promise.resolve();

            expect(exitFullscreen).toHaveBeenCalled();
            expect(document.activeElement).toBe(channel());
        });
    });

    describe('watching', () => {
        beforeEach(() => {
            channel().focus();
            home();
        });

        it.each([
            [1, 10],
            [2, 60],
            [3, 600],
        ])('jumps after %i quick presses of right', (count, seconds) => {
            for (let i = 0; i < count; i++) press('ArrowRight');
            jest.advanceTimersByTime(COUCH_TIMINGS.arrowMultiPressMs);

            expect(seekBy.mock.calls).toEqual([[seconds]]);
        });

        it('jumps backwards with left and ignores a held key', () => {
            press('ArrowLeft');
            const held = press('ArrowLeft', { repeat: true });
            jest.advanceTimersByTime(COUCH_TIMINGS.arrowMultiPressMs);

            expect(held.defaultPrevented).toBe(true);
            expect(seekBy.mock.calls).toEqual([[-10]]);
        });

        it('leaves up and down to the volume', () => {
            expect(press('ArrowUp').defaultPrevented).toBe(false);
        });

        it('toggles fullscreen on a double OK only', () => {
            press('Enter');
            expect(fullscreenClicks).not.toHaveBeenCalled();

            press('Enter');
            expect(fullscreenClicks).toHaveBeenCalledTimes(1);
        });

        it('retries a failed load with one OK', () => {
            const retry = document.createElement('button');
            retry.className = 'embedded-mpv-player__retry';
            const clicked = jest.fn();
            retry.addEventListener('click', clicked);
            element('app-embedded-mpv-player').appendChild(retry);

            press('Enter');

            expect(clicked).toHaveBeenCalledTimes(1);
        });

        it('returns to the list with Back', () => {
            const back = new Event(BACK_REQUEST_EVENT, { cancelable: true });

            expect(document.dispatchEvent(back)).toBe(false);
            expect(document.activeElement).toBe(channel());
        });
    });

    describe('outside the picture', () => {
        it('leaves the arrows and OK to the navigation', () => {
            channel().focus();

            expect(press('ArrowRight').defaultPrevented).toBe(false);
            expect(press('Enter').defaultPrevented).toBe(false);
            jest.advanceTimersByTime(1000);
            expect(seekBy).not.toHaveBeenCalled();
        });

        it('leaves Back to the application', () => {
            channel().focus();
            const back = new Event(BACK_REQUEST_EVENT, { cancelable: true });

            expect(document.dispatchEvent(back)).toBe(true);
        });

        it('lets the TV layer close an open dialog on Back', () => {
            document.body.insertAdjacentHTML(
                'beforeend',
                '<div class="cdk-overlay-pane"><div role="dialog"></div></div>'
            );
            const back = new Event(BACK_REQUEST_EVENT, { cancelable: true });

            expect(document.dispatchEvent(back)).toBe(false);
            expect(tvBack).toHaveBeenCalled();
        });
    });

    describe('remote keys', () => {
        it('skips a minute with the previous and next keys', () => {
            press('MediaTrackNext');
            press('MediaTrackPrevious');

            expect(seekBy.mock.calls).toEqual([[60], [-60]]);
        });

        it('toggles fullscreen with Menu and drops the context menu', () => {
            channel().focus();

            expect(press('ContextMenu').defaultPrevented).toBe(true);
            expect(fullscreenClicks).toHaveBeenCalledTimes(1);
            const menu = new Event('contextmenu', {
                bubbles: true,
                cancelable: true,
            });
            expect(channel().dispatchEvent(menu)).toBe(false);
        });

        it('leaves Menu and the media keys alone without a player', () => {
            element('app-embedded-mpv-player').remove();

            expect(press('ContextMenu').defaultPrevented).toBe(false);
            expect(press('MediaTrackNext').defaultPrevented).toBe(false);
        });

        it('keeps modified keys for their shortcuts', () => {
            channel().focus();

            expect(
                press('ContextMenu', { shiftKey: true }).defaultPrevented
            ).toBe(false);
        });
    });

    describe('fullscreen', () => {
        it('selects the picture on entering', () => {
            channel().focus();
            fullscreen = element('app-embedded-mpv-player');

            document.dispatchEvent(new Event('fullscreenchange'));
            jest.advanceTimersByTime(250);

            expect(document.activeElement).toBe(picture());
        });

        it('returns to the list item on leaving', () => {
            channel().focus();
            element('#pause').focus();

            document.dispatchEvent(new Event('fullscreenchange'));
            jest.advanceTimersByTime(250);

            expect(document.activeElement).toBe(channel());
        });

        it('leaves the channel panel its own arrows', () => {
            document.body.insertAdjacentHTML(
                'beforeend',
                '<app-fullscreen-channel-panel><button id="row">x</button></app-fullscreen-channel-panel>'
            );
            fullscreen = document.body;
            element('#row').focus();

            expect(press('ArrowRight').defaultPrevented).toBe(false);
        });
    });

    describe('a channel change while watching', () => {
        /** The player drops its viewport and builds another one. */
        function rebuildPlayer() {
            picture().remove();
            element('app-embedded-mpv-player').insertAdjacentHTML(
                'afterbegin',
                '<div class="embedded-mpv-player__viewport"></div>'
            );
        }

        beforeEach(() => {
            channel().focus();
            home();
        });

        it('keeps the new picture selected', () => {
            expect(press('PageDown').defaultPrevented).toBe(false);
            rebuildPlayer();
            element('#pause').focus();

            jest.advanceTimersByTime(250);

            expect(document.activeElement).toBe(picture());
            home();
            expect(document.activeElement).toBe(channel());
        });

        it('lets go as soon as another key is pressed', () => {
            press('PageDown');
            element('#pause').focus();
            press('ArrowDown');

            jest.advanceTimersByTime(1000);

            expect(document.activeElement).toBe(element('#pause'));
        });

        it('lets go once the new channel has had time to load', () => {
            press('PageUp');
            jest.advanceTimersByTime(COUCH_TIMINGS.pictureHoldMs + 250);
            element('#pause').focus();

            jest.advanceTimersByTime(1000);

            expect(document.activeElement).toBe(element('#pause'));
        });

        it('does not hold the picture for a change made from the list', () => {
            channel().focus();
            press('PageDown');

            jest.advanceTimersByTime(1000);

            expect(document.activeElement).toBe(channel());
        });
    });

    describe('held keys and surfaces above the picture', () => {
        const watching = () => {
            channel().focus();
            home();
        };

        it('counts a held Home, OK or media key once', () => {
            channel().focus();
            expect(
                press('BrowserHome', { repeat: true }).defaultPrevented
            ).toBe(true);
            expect(document.activeElement).toBe(channel());

            watching();
            expect(press('Enter', { repeat: true }).defaultPrevented).toBe(
                true
            );
            press('MediaTrackNext', { repeat: true });

            expect(fullscreenClicks).not.toHaveBeenCalled();
            expect(seekBy).not.toHaveBeenCalled();
        });

        it('applies the first jump when the direction changes', () => {
            watching();

            press('ArrowRight');
            press('ArrowLeft');
            jest.advanceTimersByTime(COUCH_TIMINGS.arrowMultiPressMs);

            expect(seekBy.mock.calls).toEqual([[10], [-10]]);
        });

        it('leaves the context menu of a mouse click alone', () => {
            const menu = new Event('contextmenu', {
                bubbles: true,
                cancelable: true,
            });

            expect(channel().dispatchEvent(menu)).toBe(true);
        });

        it.each(['app-embedded-mpv-dock-panel', 'app-player-settings-panel'])(
            'leaves the arrows and OK to a control of %s',
            (panel) => {
                element('app-embedded-mpv-player').insertAdjacentHTML(
                    'beforeend',
                    `<${panel}><button id="choice">1.5x</button></${panel}>`
                );
                fullscreen = element('app-embedded-mpv-player');
                element('#choice').focus();

                expect(press('ArrowRight').defaultPrevented).toBe(false);
                expect(press('Enter').defaultPrevented).toBe(false);
                jest.advanceTimersByTime(1000);
                expect(seekBy).not.toHaveBeenCalled();
            }
        );

        it.each(['app-embedded-mpv-player', 'body'])(
            'still jumps when %s holds the focus in fullscreen',
            (holder) => {
                fullscreen = element('app-embedded-mpv-player');
                const target = element(holder);

                press('ArrowRight', {}, target);
                jest.advanceTimersByTime(COUCH_TIMINGS.arrowMultiPressMs);

                expect(seekBy.mock.calls).toEqual([[10]]);
            }
        );

        it('leaves a text field in fullscreen its keys', () => {
            fullscreen = document.body;
            element('#search').focus();

            expect(press('ArrowLeft').defaultPrevented).toBe(false);
        });

        it('keeps another player button its single OK in fullscreen', () => {
            fullscreen = element('app-embedded-mpv-player');
            element('#pause').focus();

            expect(press('Enter').defaultPrevented).toBe(false);
        });

        it('does not let one OK press the fullscreen button', () => {
            fullscreen = element('app-embedded-mpv-player');
            element('#toggle').focus();

            expect(press('Enter').defaultPrevented).toBe(true);
            expect(exitFullscreen).not.toHaveBeenCalled();
        });

        it('leaves fullscreen with Menu', () => {
            fullscreen = element('app-embedded-mpv-player');

            expect(press('ContextMenu').defaultPrevented).toBe(true);
            expect(exitFullscreen).toHaveBeenCalledTimes(1);
            expect(fullscreenClicks).not.toHaveBeenCalled();
        });

        it('lets a second Home win over the fullscreen exit in progress', async () => {
            channel().focus();
            fullscreen = element('app-embedded-mpv-player');
            home();
            press('BrowserHome');

            await Promise.resolve();
            await Promise.resolve();

            expect(document.activeElement).toBe(element('.portal-rail-link'));
        });

        it('stays put when fullscreen cannot be left', async () => {
            channel().focus();
            fullscreen = element('app-embedded-mpv-player');
            exitFullscreen.mockRejectedValue(new Error('denied'));

            home();
            press('ContextMenu');
            await Promise.resolve();
            await Promise.resolve();

            expect(document.activeElement).toBe(channel());
        });

        it('keeps a list selection after leaving fullscreen', () => {
            element('#first').focus();

            document.dispatchEvent(new Event('fullscreenchange'));
            jest.advanceTimersByTime(250);

            expect(document.activeElement).toBe(element('#first'));
        });

        it('leaves Back to the application when the TV layer declines it', () => {
            tvBack.mockReturnValue(false);
            fullscreen = element('app-embedded-mpv-player');
            const back = new Event(BACK_REQUEST_EVENT, { cancelable: true });

            expect(document.dispatchEvent(back)).toBe(true);
        });
    });

    it('stops listening once detached', () => {
        controller.detach();
        channel().focus();

        expect(home().defaultPrevented).toBe(false);
    });
});

import { BACK_REQUEST_EVENT } from '@iptvnator/shared/interfaces';
import { COUCH_TIMINGS, CouchController } from './couch-controller';
import { CHANNEL_TIMINGS, CouchChannels } from './couch-channels';
import { CouchSelection } from './couch-selection';

describe('CouchController', () => {
    let controller: CouchController;
    let selection: CouchSelection;
    let seekBy: jest.Mock;
    let tvBack: jest.Mock;
    let tune: jest.Mock;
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
            <app-live-stream-layout></app-live-stream-layout>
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
        tune = jest.fn();
        controller = new CouchController(
            document,
            selection,
            seekBy,
            () => ({ back: tvBack }),
            new CouchChannels(document, tune, () => 0)
        );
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

    /** A short press of OK: it acts once released. */
    function ok() {
        const target = document.activeElement ?? document.body;
        press('Enter', {}, target);
        target.dispatchEvent(
            new KeyboardEvent('keyup', { key: 'Enter', bubbles: true })
        );
    }

    /** A Home press far enough from the previous one to count alone. */
    function home() {
        jest.advanceTimersByTime(1000);
        return press('BrowserHome');
    }

    describe('Home', () => {
        it('goes from the list to the picture, then to the side menu', () => {
            channel().focus();

            expect(home().defaultPrevented).toBe(true);
            expect(document.activeElement).toBe(picture());

            home();
            expect(document.activeElement).toBe(element('.portal-rail-link'));
        });

        it('leaves Home to an open dialog', () => {
            document.body.insertAdjacentHTML(
                'beforeend',
                '<div class="cdk-overlay-pane"><div role="dialog"><button id="in-dialog">ok</button></div></div>'
            );
            element('#in-dialog').focus();

            expect(home().defaultPrevented).toBe(false);
            expect(document.activeElement).toBe(element('#in-dialog'));
        });

        it('ignores Home delivered by the application over an open dialog', () => {
            document.body.insertAdjacentHTML(
                'beforeend',
                '<div class="cdk-overlay-pane"><div role="dialog"><button id="in-dialog">ok</button></div></div>'
            );
            element('#in-dialog').focus();

            controller.pressHome();

            expect(document.activeElement).toBe(element('#in-dialog'));
        });

        it('moves one area per press, however quick', () => {
            channel().focus();

            home();
            press('BrowserHome');

            expect(document.activeElement).toBe(element('.portal-rail-link'));
        });

        it('skips the picture when nothing is playing', () => {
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

        it('leaves fullscreen first and goes on from the picture', async () => {
            channel().focus();
            home();
            fullscreen = element('app-embedded-mpv-player');

            home();
            await Promise.resolve();

            expect(exitFullscreen).toHaveBeenCalled();
            expect(document.activeElement).toBe(element('.portal-rail-link'));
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
            ok();
            expect(fullscreenClicks).not.toHaveBeenCalled();

            ok();
            expect(fullscreenClicks).toHaveBeenCalledTimes(1);
        });

        it('retries a failed load with one OK', () => {
            const retry = document.createElement('button');
            retry.className = 'embedded-mpv-player__retry';
            const clicked = jest.fn();
            retry.addEventListener('click', clicked);
            element('app-embedded-mpv-player').appendChild(retry);

            ok();

            expect(clicked).toHaveBeenCalledTimes(1);
        });

        it('retries only the player holding the picture', () => {
            document.body.insertAdjacentHTML(
                'beforeend',
                '<app-embedded-mpv-player><button class="embedded-mpv-player__retry" id="other-retry">retry</button></app-embedded-mpv-player>'
            );
            const other = jest.fn();
            element('#other-retry').addEventListener('click', other);
            picture().focus();

            ok();
            ok();

            expect(other).not.toHaveBeenCalled();
            expect(fullscreenClicks).toHaveBeenCalledTimes(1);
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
            const clicked = jest.fn();
            channel().addEventListener('click', clicked);
            ok();
            expect(clicked).toHaveBeenCalledTimes(1);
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

        it('plays or pauses the embedded player with the media key', () => {
            const shortcut = jest.fn();
            const listener = (event: KeyboardEvent) => {
                if (event.key === 'k') shortcut();
            };
            document.addEventListener('keydown', listener);

            expect(press('MediaPlayPause').defaultPrevented).toBe(true);
            press('MediaPlayPause', { repeat: true });
            expect(shortcut).toHaveBeenCalledTimes(1);

            element('app-embedded-mpv-player').remove();
            expect(press('MediaPlayPause').defaultPrevented).toBe(false);
            document.removeEventListener('keydown', listener);
        });

        it("uses the player's shortcut when it has no fullscreen button", () => {
            element('#toggle').remove();
            const shortcut = jest.fn((event: Event) => {
                if ((event as KeyboardEvent).key === 'f') {
                    event.preventDefault();
                }
            });
            document.addEventListener('keydown', shortcut);

            expect(press('ContextMenu').defaultPrevented).toBe(true);

            expect(shortcut).toHaveBeenCalledWith(
                expect.objectContaining({ key: 'f' })
            );
            document.removeEventListener('keydown', shortcut);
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

        it('leaves Menu to an open dialog and to a player a surface owns', () => {
            channel().focus();
            document.body.insertAdjacentHTML(
                'beforeend',
                '<div class="cdk-overlay-pane"><div role="dialog"></div></div>'
            );
            expect(press('ContextMenu').defaultPrevented).toBe(false);
            document.querySelector('.cdk-overlay-pane')?.remove();

            element('app-embedded-mpv-player').setAttribute(
                'data-player-shortcuts-suspended',
                ''
            );
            expect(press('ContextMenu').defaultPrevented).toBe(false);
            expect(fullscreenClicks).not.toHaveBeenCalled();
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
            expect(press('PageDown').defaultPrevented).toBe(true);
            rebuildPlayer();
            element('#pause').focus();

            jest.advanceTimersByTime(250);

            expect(document.activeElement).toBe(picture());
            document.dispatchEvent(
                new Event(BACK_REQUEST_EVENT, { cancelable: true })
            );
            jest.advanceTimersByTime(1000);
            expect(document.activeElement).toBe(channel());
        });

        it('lets go on a Back request made in fullscreen', () => {
            press('PageDown');
            fullscreen = element('app-embedded-mpv-player');
            document.dispatchEvent(
                new Event(BACK_REQUEST_EVENT, { cancelable: true })
            );
            fullscreen = null;
            element('#pause').focus();

            jest.advanceTimersByTime(1000);

            expect(document.activeElement).toBe(element('#pause'));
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
                const clicked = jest.fn();
                element('#choice').addEventListener('click', clicked);
                ok();
                expect(clicked).toHaveBeenCalledTimes(1);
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
            const clicked = jest.fn();
            element('#pause').addEventListener('click', clicked);

            ok();

            expect(clicked).toHaveBeenCalledTimes(1);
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
            // The browser leaves fullscreen after both presses.
            exitFullscreen.mockImplementation(async () => undefined);
            home();
            press('BrowserHome');

            await Promise.resolve();
            await Promise.resolve();

            expect(exitFullscreen).toHaveBeenCalledTimes(2);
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

    describe('channel keys and numbers', () => {
        const digit = (value: number) => press('&', { code: `Digit${value}` });

        beforeEach(() => channel().focus());

        it.each([
            ['PageUp', 1],
            ['PageDown', -1],
        ])('takes %s as a step of %i channel', (key, step) => {
            expect(press(key).defaultPrevented).toBe(true);
            jest.advanceTimersByTime(CHANNEL_TIMINGS.zapSettleMs);

            expect(tune.mock.calls).toEqual([[{ step }]]);
        });

        it('leaves the channel keys to the lists without a player', () => {
            element('app-embedded-mpv-player').remove();

            expect(press('PageDown').defaultPrevented).toBe(false);
        });

        it('leaves the channel keys and digits to a film or a series', () => {
            element('app-live-stream-layout').remove();

            expect(press('PageDown').defaultPrevented).toBe(false);
            expect(digit(1).defaultPrevented).toBe(false);
            jest.advanceTimersByTime(CHANNEL_TIMINGS.zapSettleMs);
            expect(tune).not.toHaveBeenCalled();
        });

        it('takes them on the M3U player and the Stalker live view too', () => {
            element('app-live-stream-layout').remove();

            document.body.insertAdjacentHTML(
                'beforeend',
                '<app-video-player></app-video-player>'
            );
            expect(press('PageDown').defaultPrevented).toBe(true);

            element('app-video-player').remove();
            document.body.insertAdjacentHTML(
                'beforeend',
                '<app-stalker-live-stream-layout></app-stalker-live-stream-layout>'
            );
            expect(press('PageUp').defaultPrevented).toBe(true);
        });

        it('takes them on the live tab of favorites and recently viewed', () => {
            element('app-live-stream-layout').remove();
            document.body.insertAdjacentHTML(
                'beforeend',
                '<app-unified-live-tab></app-unified-live-tab>'
            );

            expect(press('PageDown').defaultPrevented).toBe(true);
            expect(digit(1).defaultPrevented).toBe(true);
        });

        it('leaves the channel keys to an open programme guide', () => {
            document.body.insertAdjacentHTML(
                'beforeend',
                '<app-epg-guide><button id="guide-row">Row</button></app-epg-guide>'
            );

            element('#guide-row').focus();
            expect(press('PageDown').defaultPrevented).toBe(false);

            // Nothing focused: the guide still takes the keys aimed at the page.
            (document.activeElement as HTMLElement).blur();
            expect(press('PageUp', {}, document.body).defaultPrevented).toBe(
                false
            );

            // A list outside the guide keeps changing channels.
            channel().focus();
            expect(press('PageDown').defaultPrevented).toBe(true);
            jest.advanceTimersByTime(CHANNEL_TIMINGS.zapSettleMs);
            expect(tune.mock.calls).toEqual([[{ step: -1 }]]);
        });

        it('reads digits by physical key and confirms them with OK', () => {
            expect(digit(1).defaultPrevented).toBe(true);
            digit(2);
            expect(press('Enter').defaultPrevented).toBe(true);

            expect(tune.mock.calls).toEqual([[{ number: 12 }]]);
        });

        it('leaves the digits to the multiview stage, which selects a window', () => {
            document.body.insertAdjacentHTML(
                'beforeend',
                '<div data-multiview-stage><button id="window">Window</button></div>'
            );

            element('#window').focus();
            expect(digit(1).defaultPrevented).toBe(false);
            jest.advanceTimersByTime(CHANNEL_TIMINGS.digitTimeoutMs);
            expect(tune).not.toHaveBeenCalled();

            // Outside the stage the digits still tune a channel.
            channel().focus();
            expect(digit(1).defaultPrevented).toBe(true);
            jest.advanceTimersByTime(CHANNEL_TIMINGS.digitTimeoutMs);
            expect(tune.mock.calls).toEqual([[{ number: 1 }]]);
        });

        it('counts a held digit once', () => {
            digit(4);
            press('4', { code: 'Digit4', repeat: true });
            jest.advanceTimersByTime(CHANNEL_TIMINGS.digitTimeoutMs);

            expect(tune.mock.calls).toEqual([[{ number: 4 }]]);
        });

        it('leaves digits to a text field, a dialog and shortcuts', () => {
            expect(
                press('1', { code: 'Digit1', ctrlKey: true }).defaultPrevented
            ).toBe(false);
            element('#search').focus();
            expect(digit(1).defaultPrevented).toBe(false);
            channel().focus();
            document.body.insertAdjacentHTML(
                'beforeend',
                '<div class="cdk-overlay-pane"><div role="dialog"></div></div>'
            );
            expect(digit(1).defaultPrevented).toBe(false);
            expect(press('PageDown').defaultPrevented).toBe(false);
        });
    });

    describe('a held OK', () => {
        const release = () =>
            document.activeElement?.dispatchEvent(
                new KeyboardEvent('keyup', { key: 'Enter', bubbles: true })
            );

        it('puts the player in fullscreen from a list, and only that', () => {
            channel().focus();
            const clicked = jest.fn();
            channel().addEventListener('click', clicked);

            expect(press('Enter').defaultPrevented).toBe(true);
            expect(press('Enter', { repeat: true }).defaultPrevented).toBe(
                true
            );
            jest.advanceTimersByTime(COUCH_TIMINGS.okHoldMs);
            release();

            expect(fullscreenClicks).toHaveBeenCalledTimes(1);
            expect(clicked).not.toHaveBeenCalled();
        });

        it('leaves fullscreen', () => {
            fullscreen = element('app-embedded-mpv-player');

            press('Enter', {}, fullscreen);
            jest.advanceTimersByTime(COUCH_TIMINGS.okHoldMs);

            expect(exitFullscreen).toHaveBeenCalledTimes(1);
        });

        it('is an ordinary OK when released early', () => {
            channel().focus();
            const clicked = jest.fn();
            channel().addEventListener('click', clicked);

            press('Enter');
            expect(clicked).not.toHaveBeenCalled();
            release();
            jest.advanceTimersByTime(COUCH_TIMINGS.okHoldMs);

            expect(clicked).toHaveBeenCalledTimes(1);
            expect(fullscreenClicks).not.toHaveBeenCalled();
        });

        it('acts at once while nothing plays', () => {
            element('app-embedded-mpv-player').remove();
            channel().focus();

            expect(press('Enter').defaultPrevented).toBe(false);
        });

        it('stays an ordinary key in a text field or a dialog', () => {
            element('#search').focus();
            press('Enter');
            document.body.insertAdjacentHTML(
                'beforeend',
                '<div class="cdk-overlay-pane"><div role="dialog"></div></div>'
            );
            channel().focus();
            press('Enter');
            expect(press('Enter', { repeat: true }).defaultPrevented).toBe(
                false
            );
            jest.advanceTimersByTime(COUCH_TIMINGS.okHoldMs);

            expect(fullscreenClicks).not.toHaveBeenCalled();
        });
    });

    describe('entering the rail', () => {
        const other = () => element('#other');

        beforeEach(() => {
            element('.app-rail').insertAdjacentHTML(
                'afterbegin',
                '<a class="portal-rail-link" href="#home" id="other">Home</a>'
            );
            channel().focus();
        });

        it('selects the section on screen when Left leads there', () => {
            press('ArrowLeft');
            other().focus();
            jest.advanceTimersByTime(0);

            expect(document.activeElement).toBe(
                element('.portal-rail-link[aria-current="page"]')
            );
        });

        it('leaves the arrows free inside the rail', () => {
            press('ArrowLeft');
            other().focus();
            jest.advanceTimersByTime(0);
            press('ArrowUp');
            other().focus();
            jest.advanceTimersByTime(0);

            expect(document.activeElement).toBe(other());
        });

        it('leaves a click or a later focus where it went', () => {
            press('ArrowLeft');
            jest.advanceTimersByTime(COUCH_TIMINGS.railEntryMs + 1);
            other().focus();
            jest.advanceTimersByTime(0);

            expect(document.activeElement).toBe(other());
        });
    });

    it('stops listening once detached', () => {
        controller.detach();
        channel().focus();

        expect(home().defaultPrevented).toBe(false);
    });
});

import { CHANNEL_TIMINGS, CouchChannels } from './couch-channels';

describe('CouchChannels', () => {
    let tune: jest.Mock;
    let offset: number;
    let channels: CouchChannels;

    const notice = () =>
        document.querySelector('[data-couch-notice]')?.textContent;
    const type = (digits: string) =>
        [...digits].forEach((digit) => channels.addDigit(digit));

    beforeEach(() => {
        jest.useFakeTimers();
        tune = jest.fn();
        offset = 0;
        channels = new CouchChannels(document, tune, () => offset);
    });

    afterEach(() => {
        channels.cancel();
        jest.useRealTimers();
        document.body.innerHTML = '';
    });

    describe('numbers', () => {
        it('tunes once typing pauses', () => {
            type('12');
            expect(notice()).toBe('12');
            expect(channels.typing).toBe(true);

            jest.advanceTimersByTime(CHANNEL_TIMINGS.digitTimeoutMs);

            expect(tune.mock.calls).toEqual([[{ number: 12 }]]);
            expect(channels.typing).toBe(false);
            expect(notice()).toBe('→ 12');
            jest.advanceTimersByTime(CHANNEL_TIMINGS.noticeMs);
            expect(notice()).toBeUndefined();
        });

        it('tunes at once after four digits or on submit', () => {
            type('1234');
            type('7');
            channels.submit();
            channels.submit();

            expect(tune.mock.calls).toEqual([
                [{ number: 1234 }],
                [{ number: 7 }],
            ]);
        });

        it('turns the typed number into a position with the offset', () => {
            offset = -1;

            type('5');
            channels.submit();

            expect(tune).toHaveBeenCalledWith({ number: 6 });
        });

        it('tunes nothing before the first position', () => {
            type('0');
            channels.submit();

            expect(tune).not.toHaveBeenCalled();
            expect(notice()).toBe('✕ 0');
        });

        it('shows the number over a fullscreen element', () => {
            const screen = document.body.appendChild(
                document.createElement('section')
            );
            Object.defineProperty(document, 'fullscreenElement', {
                configurable: true,
                get: () => screen,
            });

            type('3');

            expect(screen.querySelector('[data-couch-notice]')).not.toBeNull();
            Reflect.deleteProperty(document, 'fullscreenElement');
        });
    });

    describe('where the notice shows', () => {
        const shown = () =>
            document.querySelector<HTMLElement>('[data-couch-notice]')?.style;

        function player(content = '') {
            document.body.innerHTML = `<app-embedded-mpv-player>
                <div class="embedded-mpv-player--controls-enabled">
                    <div class="embedded-mpv-player__viewport">${content}</div>
                </div>
            </app-embedded-mpv-player>`;
            const video = document.querySelector(
                '.embedded-mpv-player__viewport'
            ) as HTMLElement;
            video.getBoundingClientRect = () =>
                ({ left: 400, width: 800, bottom: 500 }) as DOMRect;
        }

        it('goes below a native video, which would cover it', () => {
            player();

            type('1');

            expect(shown()?.top).toBe('508px');
            expect(shown()?.left).toBe('800px');
        });

        it('stays near the top over a video drawn in the page', () => {
            player(
                '<canvas class="embedded-mpv-player__frame-canvas"></canvas>'
            );

            type('1');

            expect(shown()?.top).toBe('12%');
            expect(shown()?.left).toBe('50%');
        });
    });

    describe('channel keys', () => {
        it('counts quick presses into one change', () => {
            channels.zap(1);
            channels.zap(1);
            expect(notice()).toBe('CH +2');

            jest.advanceTimersByTime(CHANNEL_TIMINGS.zapSettleMs);

            expect(tune.mock.calls).toEqual([[{ step: 2 }]]);
            expect(notice()).toBeUndefined();
        });

        it('stays on the channel after back and forth', () => {
            channels.zap(1);
            channels.zap(-1);
            jest.advanceTimersByTime(CHANNEL_TIMINGS.zapSettleMs);

            expect(tune).not.toHaveBeenCalled();
        });

        it('waits between two changes', () => {
            channels.zap(-1);
            jest.advanceTimersByTime(CHANNEL_TIMINGS.zapSettleMs);

            channels.zap(-1);
            jest.advanceTimersByTime(CHANNEL_TIMINGS.zapMinGapMs - 1);
            expect(tune).toHaveBeenCalledTimes(1);

            jest.advanceTimersByTime(1);
            expect(tune).toHaveBeenCalledTimes(2);
        });
    });

    it('drops what is pending when cancelled', () => {
        type('4');
        channels.zap(1);

        channels.cancel();
        jest.advanceTimersByTime(10_000);

        expect(tune).not.toHaveBeenCalled();
        expect(notice()).toBeUndefined();
    });
});

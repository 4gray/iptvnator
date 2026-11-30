import { CouchStartFocus, START_TIMINGS } from './couch-start';

describe('CouchStartFocus', () => {
    let focus: CouchStartFocus;

    const showRail = () => {
        document.body.innerHTML = `<nav class="app-rail">
            <a class="portal-rail-link" href="#home">Home</a>
            <a class="portal-rail-link" href="#live" aria-current="page" id="live">Live</a>
        </nav>`;
    };

    beforeEach(() => {
        jest.useFakeTimers();
        document.body.innerHTML = '';
        focus = new CouchStartFocus(document);
    });

    afterEach(() => {
        focus.cancel();
        jest.useRealTimers();
    });

    it('selects the section on screen once the menu shows', () => {
        focus.start();
        jest.advanceTimersByTime(START_TIMINGS.pollMs * 3);
        showRail();
        jest.advanceTimersByTime(START_TIMINGS.pollMs);

        expect(document.activeElement?.id).toBe('live');
    });

    it('keeps asking while the page is still hidden', () => {
        showRail();
        const live = document.getElementById('live') as HTMLElement;
        // A hidden element ignores the request.
        const hidden = jest.spyOn(live, 'focus').mockReturnValue(undefined);

        focus.start();
        jest.advanceTimersByTime(START_TIMINGS.pollMs * 3);
        expect(document.activeElement).toBe(document.body);
        hidden.mockRestore();
        jest.advanceTimersByTime(START_TIMINGS.pollMs);

        expect(document.activeElement).toBe(live);
    });

    it('follows the section opened since the first start', () => {
        showRail();
        focus.start();
        jest.advanceTimersByTime(START_TIMINGS.pollMs);
        document.getElementById('live')?.removeAttribute('aria-current');
        document
            .querySelector('a[href="#home"]')
            ?.setAttribute('aria-current', 'page');

        focus.start();
        jest.advanceTimersByTime(START_TIMINGS.pollMs);

        expect(document.activeElement?.getAttribute('href')).toBe('#home');
    });

    it.each(['keydown', 'pointerdown', 'wheel'])(
        'leaves the focus to the user after %s',
        (type) => {
            focus.start();
            window.dispatchEvent(new Event(type));
            showRail();
            jest.advanceTimersByTime(START_TIMINGS.pollMs);

            expect(document.activeElement).toBe(document.body);
        }
    );

    it('gives up when no menu comes', () => {
        focus.start();
        jest.advanceTimersByTime(START_TIMINGS.waitMs + START_TIMINGS.pollMs);
        showRail();
        jest.advanceTimersByTime(START_TIMINGS.pollMs);

        expect(document.activeElement).toBe(document.body);
    });

    it('does not move the focus on the settings page', () => {
        const url = window.location.href;
        window.history.pushState(null, '', '/workspace/settings');
        showRail();

        focus.start();
        jest.advanceTimersByTime(START_TIMINGS.pollMs);

        expect(document.activeElement).toBe(document.body);
        window.history.pushState(null, '', url);
    });
});

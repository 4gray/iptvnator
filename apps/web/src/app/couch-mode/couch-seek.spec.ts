import type { EmbeddedMpvSession } from '@iptvnator/shared/interfaces';
import { CouchSeek } from './couch-seek';

describe('CouchSeek', () => {
    let update: (session: EmbeddedMpvSession) => void;
    const unsubscribe = jest.fn();
    const seekEmbeddedMpvBy = jest.fn(async () => null);
    const bridge = {
        onEmbeddedMpvSessionUpdate: (
            listener: (session: EmbeddedMpvSession) => void
        ) => {
            update = listener;
            return unsubscribe;
        },
        seekEmbeddedMpvBy,
    };
    const session = (status: EmbeddedMpvSession['status'], id = 'session-1') =>
        ({ id, status }) as EmbeddedMpvSession;

    function video(duration: number, currentTime: number) {
        document.body.innerHTML =
            '<app-web-player-view><video></video></app-web-player-view>';
        const element = document.querySelector('video') as HTMLVideoElement;
        Object.defineProperty(element, 'duration', { value: duration });
        element.currentTime = currentTime;
        return element;
    }

    beforeEach(() => {
        jest.clearAllMocks();
        document.body.innerHTML = '<app-embedded-mpv-player />';
    });

    afterEach(() => {
        document.body.innerHTML = '';
    });

    it.each(['playing', 'paused'] as const)(
        'jumps through a %s Embedded MPV session in one seek',
        (status) => {
            const seek = new CouchSeek(document, bridge);
            update(session(status));

            seek.by(600);

            expect(seekEmbeddedMpvBy).toHaveBeenCalledWith('session-1', 600);
        }
    );

    it.each(['closed', 'error', 'ended'] as const)(
        'forgets a session that is %s',
        (status) => {
            const seek = new CouchSeek(document, bridge);
            update(session('playing'));
            update(session(status));

            seek.by(10);

            expect(seekEmbeddedMpvBy).not.toHaveBeenCalled();
        }
    );

    it('keeps the session when another one closes', () => {
        const seek = new CouchSeek(document, bridge);
        update(session('playing'));
        update(session('closed', 'session-0'));

        seek.by(10);

        expect(seekEmbeddedMpvBy).toHaveBeenCalledWith('session-1', 10);
    });

    it.each([
        [30, 100, 130],
        [-500, 100, 0],
        [5000, 100, 3600],
    ])('moves a web player by %i s within the file', (by, from, to) => {
        const element = video(3600, from);

        new CouchSeek(document, undefined).by(by);

        expect(element.currentTime).toBe(to);
    });

    it('leaves a live web picture where it is', () => {
        const element = video(Number.POSITIVE_INFINITY, 42);

        new CouchSeek(document, undefined).by(60);

        expect(element.currentTime).toBe(42);
    });

    it('stops listening to sessions when destroyed', () => {
        new CouchSeek(document, bridge).destroy();

        expect(unsubscribe).toHaveBeenCalled();
    });
});

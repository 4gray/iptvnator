import {
    ControlsMediaSession,
    MediaSessionPort,
    mediaSessionMetadata,
} from './controls-media-session';
import type {
    PlayerControlsCommands,
    PlayerControlsState,
} from './player-controls.model';

type Handlers = Partial<
    Record<MediaSessionAction, MediaSessionActionHandler | null>
>;

function createSession() {
    const handlers: Handlers = {};
    const positions: (MediaPositionState | undefined)[] = [];
    const session: MediaSessionPort = {
        metadata: null,
        playbackState: 'none',
        setActionHandler: (action, handler) => {
            handlers[action] = handler;
        },
        setPositionState: (state) => {
            positions.push(state);
        },
    };
    return { session, handlers, positions };
}

function createPlayer(
    session: MediaSessionPort,
    initial: Partial<PlayerControlsState> = {}
) {
    let state = {
        status: 'playing',
        positionSeconds: 30,
        durationSeconds: 600,
        isLive: false,
        canSeek: true,
        playbackSpeed: 1,
        canPreviousEpisode: false,
        canNextEpisode: true,
        ...initial,
    } as PlayerControlsState;
    const commands = {
        togglePlay: vi.fn(),
        seekTo: vi.fn(),
        seekBy: vi.fn(),
    };
    const previous = vi.fn();
    const next = vi.fn();
    const mediaSession = new ControlsMediaSession({
        session,
        createMetadata: (init) => init as unknown as MediaMetadata,
        commands: () => commands as unknown as PlayerControlsCommands,
        state: () => state,
        canSeek: () => true,
        previous,
        next,
    });
    return {
        mediaSession,
        commands,
        previous,
        next,
        set: (patch: Partial<PlayerControlsState>) => {
            state = { ...state, ...patch };
        },
    };
}

const TITLE = {
    primary: 'Sample Show',
    secondary: 'S01E02',
    artworkUrl: 'https://media.example.test/poster.jpg',
};

describe('mediaSessionMetadata', () => {
    it('maps the title lines and a remote poster', () => {
        expect(mediaSessionMetadata(TITLE)).toEqual({
            title: 'Sample Show',
            artist: 'S01E02',
            artwork: [{ src: 'https://media.example.test/poster.jpg' }],
        });
    });

    it('drops posters that are not remote addresses and empty titles', () => {
        expect(
            mediaSessionMetadata({
                primary: 'Sample Channel',
                artworkUrl: 'file:///tmp/logo.png',
            })
        ).toEqual({ title: 'Sample Channel', artist: '', artwork: [] });
        expect(mediaSessionMetadata({ primary: '  ' })).toBeNull();
        expect(mediaSessionMetadata(null)).toBeNull();
    });
});

describe('ControlsMediaSession', () => {
    it('publishes the title, the state and the position', () => {
        const { session, positions } = createSession();
        const player = createPlayer(session);

        player.mediaSession.sync(TITLE);

        expect(session.metadata).toMatchObject({ title: 'Sample Show' });
        expect(session.playbackState).toBe('playing');
        expect(positions.at(-1)).toEqual({
            duration: 600,
            position: 30,
            playbackRate: 1,
        });
        player.mediaSession.release();
    });

    it('answers the media keys with the player commands', () => {
        const { session, handlers } = createSession();
        const player = createPlayer(session);
        player.mediaSession.sync(TITLE);

        handlers.pause?.({ action: 'pause' });
        handlers.play?.({ action: 'play' });
        expect(player.commands.togglePlay).toHaveBeenCalledTimes(1);

        handlers.seekforward?.({ action: 'seekforward' });
        handlers.seekbackward?.({ action: 'seekbackward', seekOffset: 30 });
        handlers.seekto?.({ action: 'seekto', seekTime: 120 });
        expect(player.commands.seekBy).toHaveBeenNthCalledWith(1, 10);
        expect(player.commands.seekBy).toHaveBeenNthCalledWith(2, -30);
        expect(player.commands.seekTo).toHaveBeenCalledWith(120);

        handlers.nexttrack?.({ action: 'nexttrack' });
        expect(player.next).toHaveBeenCalledTimes(1);
        expect(handlers.previoustrack).toBeUndefined();
        player.mediaSession.release();
    });

    it('offers no seeking and no position on a live stream', () => {
        const { session, handlers, positions } = createSession();
        const player = createPlayer(session, {
            isLive: true,
            durationSeconds: null,
            canNextEpisode: false,
        });

        player.mediaSession.sync({ primary: 'Sample Channel' });

        expect(handlers.seekto).toBeUndefined();
        expect(handlers.nexttrack).toBeUndefined();
        expect(handlers.play).toBeTypeOf('function');
        expect(positions.at(-1)).toBeUndefined();
        player.mediaSession.release();
    });

    it('unbinds an action that stops being available', () => {
        const { session, handlers } = createSession();
        const player = createPlayer(session);
        player.mediaSession.sync(TITLE);
        expect(handlers.nexttrack).toBeTypeOf('function');

        player.set({ canNextEpisode: false });
        player.mediaSession.sync(TITLE);

        expect(handlers.nexttrack).toBeNull();
        player.mediaSession.release();
    });

    it('clears the session when playback stops or the player leaves', () => {
        const { session, handlers } = createSession();
        const player = createPlayer(session);
        player.mediaSession.sync(TITLE);

        player.set({ status: 'ended' });
        player.mediaSession.sync(TITLE);

        expect(session.metadata).toBeNull();
        expect(session.playbackState).toBe('none');
        expect(handlers.play).toBeNull();
    });

    it('keeps the session through buffering but does not start one', () => {
        const { session, handlers } = createSession();
        const player = createPlayer(session, { status: 'loading' });
        player.mediaSession.sync(TITLE);
        expect(session.metadata).toBeNull();

        player.set({ status: 'playing' });
        player.mediaSession.sync(TITLE);
        player.set({ status: 'loading' });
        player.mediaSession.sync(TITLE);

        expect(session.metadata).toMatchObject({ title: 'Sample Show' });
        expect(session.playbackState).toBe('playing');
        expect(handlers.nexttrack).toBeTypeOf('function');
        player.mediaSession.release();
    });

    it('belongs to the player that started playing last', () => {
        const { session, handlers } = createSession();
        const first = createPlayer(session);
        const second = createPlayer(session, { status: 'paused' });
        first.mediaSession.sync({ primary: 'First' });
        second.mediaSession.sync({ primary: 'Second' });
        expect(session.metadata).toMatchObject({ title: 'First' });

        second.set({ status: 'playing' });
        second.mediaSession.sync({ primary: 'Second' });
        first.mediaSession.release();

        expect(session.metadata).toMatchObject({ title: 'Second' });
        handlers.pause?.({ action: 'pause' });
        expect(second.commands.togglePlay).toHaveBeenCalledTimes(1);
        expect(first.commands.togglePlay).not.toHaveBeenCalled();
        second.mediaSession.release();
    });

    it('is not taken back by an older player that is merely still playing', () => {
        const { session } = createSession();
        const first = createPlayer(session);
        const second = createPlayer(session);
        first.mediaSession.sync({ primary: 'First' });
        second.mediaSession.sync({ primary: 'Second' });

        first.set({ positionSeconds: 31 });
        first.mediaSession.sync({ primary: 'First' });
        second.set({ status: 'paused' });
        second.mediaSession.sync({ primary: 'Second' });
        first.set({ positionSeconds: 32 });
        first.mediaSession.sync({ primary: 'First' });

        expect(session.metadata).toMatchObject({ title: 'Second' });
        expect(session.playbackState).toBe('paused');
        second.mediaSession.release();
        first.mediaSession.release();
    });

    it('hands the actions over with the session', () => {
        const { session, handlers } = createSession();
        const film = createPlayer(session);
        const live = createPlayer(session, {
            status: 'paused',
            isLive: true,
            durationSeconds: null,
            canNextEpisode: false,
        });
        film.mediaSession.sync({ primary: 'Film' });
        live.set({ status: 'playing' });
        live.mediaSession.sync({ primary: 'Channel' });

        expect(handlers.seekto).toBeNull();
        expect(handlers.nexttrack).toBeNull();
        handlers.pause?.({ action: 'pause' });
        expect(live.commands.togglePlay).toHaveBeenCalledTimes(1);
        expect(film.commands.togglePlay).not.toHaveBeenCalled();

        film.set({ status: 'paused' });
        film.mediaSession.sync({ primary: 'Film' });
        film.set({ status: 'playing' });
        film.mediaSession.sync({ primary: 'Film' });
        handlers.pause?.({ action: 'pause' });
        handlers.seekto?.({ action: 'seekto', seekTime: 60 });

        expect(film.commands.togglePlay).toHaveBeenCalledTimes(1);
        expect(film.commands.seekTo).toHaveBeenCalledWith(60);
        film.mediaSession.release();
        live.mediaSession.release();
    });

    it('survives a browser that rejects an action or a position', () => {
        const { session } = createSession();
        session.setActionHandler = () => {
            throw new TypeError('unknown action');
        };
        session.setPositionState = () => {
            throw new TypeError('bad position');
        };
        const player = createPlayer(session);

        expect(() => player.mediaSession.sync(TITLE)).not.toThrow();
        player.mediaSession.release();
    });
});

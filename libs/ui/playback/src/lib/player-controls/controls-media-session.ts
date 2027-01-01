import type {
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerMediaTitle,
} from './player-controls.model';

/** How far a media key seeks when the system names no distance. */
const MEDIA_SESSION_SEEK_SECONDS = 10;

/** The actions the controls answer; the rest stay with the system. */
const MEDIA_SESSION_ACTIONS = [
    'play',
    'pause',
    'seekbackward',
    'seekforward',
    'seekto',
    'previoustrack',
    'nexttrack',
] as const satisfies readonly MediaSessionAction[];
type HandledAction = (typeof MEDIA_SESSION_ACTIONS)[number];

/** The part of `navigator.mediaSession` the controls use. */
export type MediaSessionPort = Pick<
    MediaSession,
    'metadata' | 'playbackState' | 'setActionHandler' | 'setPositionState'
>;

export interface ControlsMediaSessionDeps {
    session: MediaSessionPort;
    createMetadata: (init: MediaMetadataInit) => MediaMetadata;
    commands: () => PlayerControlsCommands;
    state: () => PlayerControlsState;
    canSeek: () => boolean;
    previous: () => void;
    next: () => void;
}

/**
 * Only one player owns the system's media session at a time. With several
 * on screen (multiview, the mini-player) it belongs to the one that was
 * playing last, and a player that goes away clears it only if it is still
 * the owner.
 */
let owner: { drop(): void } | null = null;

/** What the system shows for a title: name, second line, poster. */
export function mediaSessionMetadata(
    title: PlayerMediaTitle | null
): MediaMetadataInit | null {
    const primary = title?.primary?.trim();
    if (!primary) {
        return null;
    }
    const artwork = title?.artworkUrl?.trim();
    return {
        title: primary,
        artist: title?.secondary?.trim() ?? '',
        // Remote posters only: the system fetches the address itself.
        artwork:
            artwork && /^https?:\/\//i.test(artwork) ? [{ src: artwork }] : [],
    };
}

/**
 * Publishes the playing title to the operating system (media keys on the
 * keyboard and headphones, the system's "now playing" card) through the
 * Media Session API and answers its actions with the player's commands.
 * The API is live only while the page plays audible media, so it serves the
 * web engines; Embedded MPV decodes outside the page and is not covered.
 */
export class ControlsMediaSession {
    /** What the next owner calls so that none of these handlers stay bound. */
    private readonly token = { drop: () => this.unbindAll() };
    private wasPlaying = false;
    private readonly handled = new Set<HandledAction>();

    constructor(private readonly deps: ControlsMediaSessionDeps) {}

    /** Call whenever the title or the playback state changes. */
    sync(title: PlayerMediaTitle | null): void {
        const state = this.deps.state();
        const playing = state.status === 'playing';
        // Buffering (`loading`) keeps a session its player already owns: the
        // title and the next-episode key must survive a network stall.
        const active =
            playing ||
            state.status === 'paused' ||
            (state.status === 'loading' && owner === this.token);
        // Starting to play takes the session over; merely still playing
        // does not take it back from a player that started later.
        if ((playing && !this.wasPlaying) || (active && !owner)) {
            if (owner !== this.token) {
                owner?.drop();
                owner = this.token;
            }
        }
        if (state.status !== 'loading') {
            // Resuming after a stall is not a new start.
            this.wasPlaying = playing;
        }
        if (owner !== this.token) {
            return;
        }
        if (!active) {
            this.release();
            return;
        }
        const metadata = mediaSessionMetadata(title);
        this.deps.session.metadata = metadata
            ? this.deps.createMetadata(metadata)
            : null;
        this.deps.session.playbackState =
            state.status === 'paused' ? 'paused' : 'playing';
        this.syncActions(state);
        this.syncPosition(state);
    }

    /** The player went away, or stopped: hand the session back. */
    release(): void {
        if (owner !== this.token) {
            return;
        }
        owner = null;
        this.unbindAll();
        this.deps.session.metadata = null;
        this.deps.session.playbackState = 'none';
    }

    private unbindAll(): void {
        for (const action of this.handled) {
            this.setHandler(action, null);
        }
        this.handled.clear();
    }

    private syncActions(state: PlayerControlsState): void {
        const seek = this.deps.canSeek() && state.canSeek && !state.isLive;
        const wanted: Record<HandledAction, boolean> = {
            play: true,
            pause: true,
            seekbackward: seek,
            seekforward: seek,
            seekto: seek,
            previoustrack: state.canPreviousEpisode,
            nexttrack: state.canNextEpisode,
        };
        for (const action of MEDIA_SESSION_ACTIONS) {
            if (wanted[action] === this.handled.has(action)) {
                continue;
            }
            if (wanted[action]) {
                this.handled.add(action);
                this.setHandler(action, (details) =>
                    this.handle(action, details)
                );
            } else {
                this.handled.delete(action);
                this.setHandler(action, null);
            }
        }
    }

    private handle(
        action: HandledAction,
        details: MediaSessionActionDetails
    ): void {
        const commands = this.deps.commands();
        const playing = this.deps.state().status === 'playing';
        const offset = details.seekOffset || MEDIA_SESSION_SEEK_SECONDS;
        switch (action) {
            case 'play':
                if (!playing) commands.togglePlay();
                break;
            case 'pause':
                if (playing) commands.togglePlay();
                break;
            case 'seekbackward':
                commands.seekBy(-offset);
                break;
            case 'seekforward':
                commands.seekBy(offset);
                break;
            case 'seekto':
                if (typeof details.seekTime === 'number') {
                    commands.seekTo(details.seekTime);
                }
                break;
            case 'previoustrack':
                this.deps.previous();
                break;
            case 'nexttrack':
                this.deps.next();
                break;
        }
    }

    private syncPosition(state: PlayerControlsState): void {
        const duration = state.durationSeconds;
        try {
            if (
                state.isLive ||
                duration === null ||
                !Number.isFinite(duration) ||
                duration <= 0
            ) {
                // No argument clears the position (live has no length).
                this.deps.session.setPositionState();
                return;
            }
            this.deps.session.setPositionState({
                duration,
                position: Math.min(
                    Math.max(state.positionSeconds, 0),
                    duration
                ),
                playbackRate: state.playbackSpeed > 0 ? state.playbackSpeed : 1,
            });
        } catch {
            // A browser that rejects the values keeps its own position.
        }
    }

    private setHandler(
        action: HandledAction,
        handler: MediaSessionActionHandler | null
    ): void {
        try {
            this.deps.session.setActionHandler(action, handler);
        } catch {
            // An action this browser does not know: the key stays unbound.
        }
    }
}

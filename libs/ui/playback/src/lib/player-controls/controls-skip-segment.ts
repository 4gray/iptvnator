import { Signal, computed, signal } from '@angular/core';
import type {
    PlayerControlsCapabilities,
    PlayerControlsState,
    PlayerSkipSegment,
} from './player-controls.model';

/**
 * The button gives up this close to a segment's end: the jump would save
 * the viewer nothing and the button would flash for a moment.
 */
export const SKIP_SEGMENT_END_MARGIN_SECONDS = 1.5;
/**
 * With the controls hidden the button stays for this much of the segment,
 * then leaves the picture alone; showing the controls brings it back.
 */
export const SKIP_SEGMENT_IDLE_SECONDS = 8;
/** How long "Undo" is offered after a skip. */
export const SKIP_SEGMENT_UNDO_MS = 5000;

/** The segment the playback position is inside, if any. */
export function activeSkipSegment(
    segments: readonly PlayerSkipSegment[] | null,
    positionSeconds: number
): PlayerSkipSegment | null {
    for (const segment of segments ?? []) {
        if (
            Number.isFinite(segment.startSeconds) &&
            Number.isFinite(segment.endSeconds) &&
            positionSeconds >= segment.startSeconds &&
            positionSeconds <
                segment.endSeconds - SKIP_SEGMENT_END_MARGIN_SECONDS
        ) {
            return segment;
        }
    }
    return null;
}

export interface ControlsSkipSegmentDeps {
    segments: Signal<readonly PlayerSkipSegment[] | null>;
    state: Signal<PlayerControlsState>;
    capabilities: Signal<PlayerControlsCapabilities>;
    showControls: Signal<boolean>;
    /** The settings panel covers the button's corner; it yields while open. */
    settingsOpen: Signal<boolean>;
    /** The dock is on screen (not auto-hidden). */
    controlsVisible: Signal<boolean>;
    seekTo: (seconds: number) => void;
}

/**
 * When the "Skip intro" / "Skip recap" button shows: a host supplied the
 * episode's segments, the playback position is inside one of them and the
 * engine can seek. Like the "Up next" card it does not need the controls:
 * for the first seconds of a segment it shows over the bare picture, since
 * a viewer waiting through the opening titles has no reason to move the
 * mouse first. Pressing it seeks to the segment's end and offers "Undo"
 * for a few seconds.
 */
export class ControlsSkipSegment {
    constructor(private readonly deps: ControlsSkipSegmentDeps) {}

    readonly segment = computed<PlayerSkipSegment | null>(() => {
        const state = this.deps.state();
        if (
            state.isLive ||
            !state.canSeek ||
            !this.deps.capabilities().seek ||
            !this.deps.showControls() ||
            this.deps.settingsOpen()
        ) {
            return null;
        }
        return activeSkipSegment(
            this.deps.segments(),
            Math.max(0, state.positionSeconds)
        );
    });

    /**
     * The segment the button offers. An auto-skip segment never gets one:
     * it is skipped on entry, and a viewer who seeks back into it chose to
     * watch it. With the controls hidden the offer lasts only the segment's
     * first seconds.
     */
    readonly buttonSegment = computed(() => {
        const segment = this.segment();
        if (!segment || segment.autoSkip || segment === this.dismissed()) {
            return null;
        }
        const elapsed =
            Math.max(0, this.deps.state().positionSeconds) -
            segment.startSeconds;
        return this.deps.controlsVisible() ||
            elapsed < SKIP_SEGMENT_IDLE_SECONDS
            ? segment
            : null;
    });

    /** The segment whose offer the viewer closed with Escape. */
    private readonly dismissed = signal<PlayerSkipSegment | null>(null);

    /**
     * Escape: closes the "Skip" offer for this segment, or a pending "Undo".
     * True when there was one, so the key goes no further.
     */
    dismissIfVisible(): boolean {
        const segment = this.buttonSegment();
        const undo = this.canUndo();
        if (!segment && !undo) {
            return false;
        }
        this.dismissed.set(segment);
        this.clearUndo();
        return true;
    }

    /** Where "Undo" returns to, and the segment that was skipped. */
    private readonly undoState = signal<{
        segment: PlayerSkipSegment;
        positionSeconds: number;
    } | null>(null);
    private undoTimer: ReturnType<typeof setTimeout> | null = null;

    /** "Undo" is on offer: a skip just happened in this episode. */
    readonly canUndo = computed(() => {
        const undo = this.undoState();
        return (
            !!undo &&
            !this.deps.settingsOpen() &&
            this.deps.showControls() &&
            (this.deps.segments() ?? []).includes(undo.segment)
        );
    });

    readonly labelKey = computed(() =>
        this.segment()?.kind === 'recap'
            ? 'EMBEDDED_MPV.PLAYER.SKIP_RECAP'
            : 'EMBEDDED_MPV.PLAYER.SKIP_INTRO'
    );

    /** Auto-skip segments already skipped; a new episode brings new objects. */
    private readonly autoSkipped = new WeakSet<PlayerSkipSegment>();

    /**
     * Seeks past the active auto-skip segment the first time playback enters
     * it — once only, so seeking back into it never loops.
     */
    autoSkip(): void {
        const segment = this.segment();
        if (!segment?.autoSkip || this.autoSkipped.has(segment)) {
            return;
        }
        this.autoSkipped.add(segment);
        this.skip();
    }

    /**
     * The keyboard shortcut: skips the offered segment, or takes the last
     * skip back while "Undo" is on offer. Skipping wins when both are on
     * offer (a recap followed at once by the intro), so two presses clear
     * both; the "Undo" button stays beside "Skip". False when there was
     * neither.
     */
    activate(): boolean {
        if (this.buttonSegment()) {
            this.skip();
            return true;
        }
        if (this.canUndo()) {
            this.undo();
            return true;
        }
        return false;
    }

    /** Returns to where the viewer was before the skip. */
    undo(): void {
        const undo = this.undoState();
        if (!undo || !this.canUndo()) {
            return;
        }
        // The viewer chose to watch it: auto-skip must not take it again.
        this.autoSkipped.add(undo.segment);
        this.clearUndo();
        this.deps.seekTo(undo.positionSeconds);
    }

    /** Drops the pending "Undo" offer and its timer. */
    clearUndo(): void {
        if (this.undoTimer !== null) {
            clearTimeout(this.undoTimer);
            this.undoTimer = null;
        }
        this.undoState.set(null);
    }

    skip(): void {
        const segment = this.segment();
        if (!segment) {
            return;
        }
        const { durationSeconds, positionSeconds } = this.deps.state();
        // A second skip inside the undo window (a recap that runs straight
        // into the intro) keeps the first return point.
        const origin = this.canUndo()
            ? this.undoState()?.positionSeconds
            : undefined;
        this.clearUndo();
        this.undoState.set({
            segment,
            positionSeconds: origin ?? Math.max(0, positionSeconds),
        });
        this.undoTimer = setTimeout(
            () => this.clearUndo(),
            SKIP_SEGMENT_UNDO_MS
        );
        // A segment reported past the file's end (a different cut of the
        // episode) must not seek beyond it.
        const target =
            typeof durationSeconds === 'number' &&
            Number.isFinite(durationSeconds) &&
            durationSeconds > 0
                ? Math.min(segment.endSeconds, durationSeconds)
                : segment.endSeconds;
        this.deps.seekTo(target);
    }
}

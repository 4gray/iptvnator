import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    computed,
    effect,
    inject,
    input,
    signal,
    untracked,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
    ControlsSkipSegment,
    SKIP_SEGMENT_IDLE_SECONDS,
} from './controls-skip-segment';
import { injectOnlineSkipSegments } from './online-skip-segments';
import type {
    PlayerController,
    PlayerSkipSegment,
} from './player-controls.model';

/**
 * The "Skip intro" / "Skip recap" button in the player's bottom-right
 * corner, shown while the playback position is inside one of the episode's
 * segments (see `ControlsSkipSegment`). For the segment's first seconds it
 * shows even when the controls are hidden, sitting low over the video, and
 * it rises above the dock whenever the dock is shown. A press (or `S`)
 * seeks to the segment's end and swaps the button for "Undo" for a few
 * seconds; a segment the host flags `autoSkip` is skipped on entry
 * instead, with only "Undo" shown.
 *
 * The segments come from the host (the file's chapters) or, for a series
 * episode with no chapters, from an online lookup the viewer agreed to
 * (`injectOnlineSkipSegments`). Until the viewer has answered, the same
 * corner asks once at the start of an episode.
 */
@Component({
    selector: 'app-player-skip-segment-button',
    templateUrl: './player-skip-segment-button.component.html',
    styleUrl: './player-skip-segment-button.component.scss',
    imports: [MatIconModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'player-skip',
        '[class.player-skip--compact]': 'compact()',
        '[class.player-skip--raised]': 'raised()',
    },
})
export class PlayerSkipSegmentButtonComponent {
    readonly controller = input.required<PlayerController>();
    readonly segments = input<readonly PlayerSkipSegment[] | null>(null);
    readonly showControls = input(true);
    /** The settings panel covers the corner; the button yields while open. */
    readonly settingsOpen = input(false);
    readonly compact = input(false);
    /** The dock is shown: the button moves above it. */
    readonly raised = input(false);

    private readonly state = computed(() => this.controller().state());
    private readonly online = injectOnlineSkipSegments({
        hostHasSegments: computed(() => !!this.segments()?.length),
        durationSeconds: computed(() => this.state().durationSeconds ?? 0),
        positionSeconds: computed(() => this.state().positionSeconds),
        isLive: computed(() => this.state().isLive),
    });
    private readonly skipSegment = new ControlsSkipSegment({
        segments: computed(() =>
            this.segments()?.length ? this.segments() : this.online.segments()
        ),
        state: this.state,
        capabilities: computed(() => this.controller().capabilities()),
        showControls: this.showControls,
        settingsOpen: this.settingsOpen,
        controlsVisible: this.raised,
        seekTo: (seconds) => this.controller().commands.seekTo(seconds),
    });
    readonly segment = this.skipSegment.buttonSegment;
    readonly labelKey = this.skipSegment.labelKey;
    readonly canUndo = this.skipSegment.canUndo;
    /**
     * Ask whether intro times may be looked up online. It yields to the
     * buttons and to the settings panel. Like the button it shows over the
     * bare picture for the episode's first seconds, then only with the dock.
     */
    /** Keyboard focus is on an answer: the card must not hide under it. */
    readonly consentFocused = signal(false);
    readonly consentPrompt = computed(
        () =>
            this.online.consentNeeded() &&
            this.showControls() &&
            (this.raised() ||
                this.consentFocused() ||
                this.state().positionSeconds < SKIP_SEGMENT_IDLE_SECONDS) &&
            !this.settingsOpen() &&
            !this.segment() &&
            !this.canUndo()
    );

    constructor() {
        inject(DestroyRef).onDestroy(() => this.skipSegment.clearUndo());
        effect(() => {
            // A card removed with the focus inside gets no `focusout`.
            if (!this.consentPrompt()) {
                this.consentFocused.set(false);
            }
        });
        effect(() => {
            // Re-checked on every position update; seeks once per segment.
            void this.skipSegment.segment();
            untracked(() => this.skipSegment.autoSkip());
        });
    }

    skip(): void {
        this.skipSegment.skip();
    }

    undo(): void {
        this.skipSegment.undo();
    }

    answerConsent(allow: boolean): void {
        this.consentFocused.set(false);
        this.online.answer(allow);
    }

    /** Escape; false when nothing was on offer. */
    dismiss(): boolean {
        return this.skipSegment.dismissIfVisible();
    }

    /** The `S` shortcut; false when there is nothing to skip or undo. */
    activate(): boolean {
        return this.skipSegment.activate();
    }
}

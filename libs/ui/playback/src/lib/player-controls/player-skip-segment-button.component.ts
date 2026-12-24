import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    computed,
    effect,
    inject,
    input,
    untracked,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { ControlsSkipSegment } from './controls-skip-segment';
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

    private readonly skipSegment = new ControlsSkipSegment({
        segments: this.segments,
        state: computed(() => this.controller().state()),
        capabilities: computed(() => this.controller().capabilities()),
        showControls: this.showControls,
        settingsOpen: this.settingsOpen,
        controlsVisible: this.raised,
        seekTo: (seconds) => this.controller().commands.seekTo(seconds),
    });
    readonly segment = this.skipSegment.buttonSegment;
    readonly labelKey = this.skipSegment.labelKey;
    readonly canUndo = this.skipSegment.canUndo;

    constructor() {
        inject(DestroyRef).onDestroy(() => this.skipSegment.clearUndo());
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

    /** Escape; false when nothing was on offer. */
    dismiss(): boolean {
        return this.skipSegment.dismissIfVisible();
    }

    /** The `S` shortcut; false when there is nothing to skip or undo. */
    activate(): boolean {
        return this.skipSegment.activate();
    }
}

import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    effect,
    ElementRef,
    inject,
    input,
    NgZone,
    viewChildren,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import {
    paintSourceSignal,
    SOURCE_SIGNAL_FPS,
    SourceSignalKind,
} from './source-signal-painter';

/**
 * A source that cannot show its catalog, drawn as a broken TV picture
 * (UI guidelines, Source Signal Screen): a full-pane effect per cause, the
 * mascot holding a screen with the same effect, and a lower-third block with
 * the plate, heading, description, one note and the host's actions
 * (projected). The screen is a fixed stage: it stays dark in every theme.
 */
@Component({
    selector: 'app-source-signal-view',
    templateUrl: './source-signal-view.component.html',
    styleUrl: './source-signal-view.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        '[attr.data-signal]': 'kind()',
    },
})
export class SourceSignalViewComponent {
    private readonly zone = inject(NgZone);
    private readonly document = inject(DOCUMENT);

    readonly kind = input.required<SourceSignalKind>();
    /** Short broadcast label, e.g. "No signal"; shown in capitals. */
    readonly plate = input.required<string>();
    readonly sourceName = input<string | null>(null);
    readonly heading = input.required<string>();
    readonly description = input<string | null>(null);
    /** One line of facts under the description (next retry, expiry date). */
    readonly note = input<string | null>(null);

    private readonly screens =
        viewChildren<ElementRef<HTMLCanvasElement>>('screen');

    private timer: ReturnType<typeof setInterval> | null = null;
    private time = 0;
    private rendered = false;
    private readonly motion =
        this.document.defaultView?.matchMedia?.(
            '(prefers-reduced-motion: reduce)'
        ) ?? null;
    private readonly sync = (): void => this.restart();

    constructor() {
        afterNextRender(() => {
            this.rendered = true;
            this.restart();
        });
        // A new cause repaints at once and picks its own frame rate.
        effect(() => {
            this.kind();
            this.screens();
            if (this.rendered) this.restart();
        });

        this.document.addEventListener('visibilitychange', this.sync);
        this.motion?.addEventListener?.('change', this.sync);
        inject(DestroyRef).onDestroy(() => {
            this.stop();
            this.document.removeEventListener('visibilitychange', this.sync);
            this.motion?.removeEventListener?.('change', this.sync);
        });
    }

    private paint(): void {
        const kind = this.kind();
        this.time += 0.04;
        for (const screen of this.screens()) {
            paintSourceSignal(screen.nativeElement, kind, this.time);
        }
    }

    private stop(): void {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    /**
     * One still frame when motion is unwelcome or nobody can see the page;
     * otherwise the cause's frame rate, outside Angular so the loop never
     * runs change detection.
     */
    private restart(): void {
        this.stop();
        this.paint();
        if (this.motion?.matches || this.document.hidden) return;
        const interval = 1000 / SOURCE_SIGNAL_FPS[this.kind()];
        this.zone.runOutsideAngular(() => {
            this.timer = setInterval(() => this.paint(), interval);
        });
    }
}

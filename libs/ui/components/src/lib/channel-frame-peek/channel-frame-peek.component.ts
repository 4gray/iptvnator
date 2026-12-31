import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    InjectionToken,
    Injector,
    input,
    signal,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { injectChannelFrame } from '@iptvnator/services';

/**
 * Provided by the lists that show a channel's kept frame on hover: the
 * fullscreen channel panel and the multiview stream picker. Ordinary channel
 * lists do not provide it, so their rows stay plain. `playlistId` names the
 * rows' source when the list has one source; a row can name its own.
 */
export interface ChannelFramePeekContext {
    readonly playlistId?: () => string | null | undefined;
}
export const CHANNEL_FRAME_PEEK = new InjectionToken<ChannelFramePeekContext>(
    'CHANNEL_FRAME_PEEK'
);

/** An injector that turns the peek on for a template rendered under it. */
export function channelFramePeekInjector(
    parent: Injector,
    playlistId?: () => string | null | undefined
): Injector {
    return Injector.create({
        providers: [{ provide: CHANNEL_FRAME_PEEK, useValue: { playlistId } }],
        parent,
    });
}

const SHOW_DELAY_MS = 250;
const CARD_WIDTH = 280;
const CARD_HEIGHT = 196;
const GAP = 12;

/**
 * A card beside a hovered or focused channel row with the frame kept while
 * the channel was watched (lab "Covers from watched channels"). Fixed
 * positioning keeps it inside a fullscreen element, where an overlay
 * container attached to the body would not show.
 */
@Component({
    selector: 'app-channel-frame-peek',
    templateUrl: './channel-frame-peek.component.html',
    styleUrl: './channel-frame-peek.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [TranslatePipe],
})
export class ChannelFramePeekComponent {
    readonly name = input('');
    /** The row's source; wins over the list's. */
    readonly playlistId = input<string | null | undefined>(null);

    private readonly enabledHere = inject(CHANNEL_FRAME_PEEK, {
        optional: true,
    });
    private readonly frameOf = injectChannelFrame();
    private readonly host = inject(ElementRef<HTMLElement>);

    readonly position = signal<{ left: number; top: number } | null>(null);

    /** Without a known source there is no frame: names repeat across sources. */
    readonly frame = computed(() => {
        if (!this.enabledHere) return null;
        const playlistId = this.playlistId() ?? this.enabledHere.playlistId?.();
        return playlistId ? this.frameOf(playlistId, this.name()) : null;
    });

    constructor() {
        if (!this.enabledHere) return;
        const row = (this.host.nativeElement as HTMLElement).parentElement;
        if (!row) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const show = () => {
            clearTimeout(timer);
            timer = setTimeout(() => this.place(row), SHOW_DELAY_MS);
        };
        const hide = () => {
            clearTimeout(timer);
            this.position.set(null);
        };
        const events: [string, () => void][] = [
            ['pointerenter', show],
            ['pointerleave', hide],
            ['focusin', show],
            ['focusout', hide],
            ['pointerdown', hide],
        ];
        for (const [type, handler] of events)
            row.addEventListener(type, handler);
        inject(DestroyRef).onDestroy(() => {
            clearTimeout(timer);
            for (const [type, handler] of events)
                row.removeEventListener(type, handler);
        });
    }

    private place(row: HTMLElement): void {
        if (!this.frame()) return;
        const rect = row.getBoundingClientRect();
        const fitsRight =
            rect.right + GAP + CARD_WIDTH <= window.innerWidth - GAP;
        const left = fitsRight
            ? rect.right + GAP
            : Math.max(GAP, rect.left - GAP - CARD_WIDTH);
        const top = Math.min(
            Math.max(GAP, rect.top + rect.height / 2 - CARD_HEIGHT / 2),
            window.innerHeight - CARD_HEIGHT - GAP
        );
        this.position.set({ left, top });
    }
}

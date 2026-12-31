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
import {
    CdkConnectedOverlay,
    type ConnectedPosition,
} from '@angular/cdk/overlay';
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
const GAP = 12;

/** Beside the row, on the right when it fits, else on the left. */
const POSITIONS: ConnectedPosition[] = [
    {
        originX: 'end',
        originY: 'center',
        overlayX: 'start',
        overlayY: 'center',
        offsetX: GAP,
    },
    {
        originX: 'start',
        originY: 'center',
        overlayX: 'end',
        overlayY: 'center',
        offsetX: -GAP,
    },
];

/**
 * A card beside a hovered or focused channel row with the frame kept while
 * the channel was watched (lab "Covers from watched channels"). It is a CDK
 * overlay: the rows sit in a virtual scroll viewport (`contain: strict`) that
 * clips anything inside, and the app's fullscreen overlay container keeps the
 * card visible in fullscreen.
 */
@Component({
    selector: 'app-channel-frame-peek',
    templateUrl: './channel-frame-peek.component.html',
    styleUrl: './channel-frame-peek.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [CdkConnectedOverlay, TranslatePipe],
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

    readonly open = signal(false);
    readonly positions = POSITIONS;
    /** The hovered row the card is placed beside. */
    readonly row = (this.host.nativeElement as HTMLElement).parentElement;

    /** Without a known source there is no frame: names repeat across sources. */
    readonly frame = computed(() => {
        if (!this.enabledHere) return null;
        const playlistId = this.playlistId() ?? this.enabledHere.playlistId?.();
        return playlistId ? this.frameOf(playlistId, this.name()) : null;
    });

    constructor() {
        if (!this.enabledHere) return;
        const row = this.row;
        if (!row) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const show = () => {
            clearTimeout(timer);
            timer = setTimeout(() => this.open.set(true), SHOW_DELAY_MS);
        };
        const hide = () => {
            clearTimeout(timer);
            this.open.set(false);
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
}

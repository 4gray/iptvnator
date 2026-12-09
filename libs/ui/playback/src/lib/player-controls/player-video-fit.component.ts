import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    ElementRef,
    inject,
    input,
    output,
    signal,
    untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import type { VideoFitMode } from './video-fit';
import { WebVideoFitController } from './web-video-fit-controller';

@Component({
    selector: 'app-player-video-fit',
    imports: [
        MatButtonModule,
        MatIconModule,
        MatMenuModule,
        MatTooltipModule,
        TranslatePipe,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { '[class.floating]': 'floating()' },
    template: `
        @if (video()) {
            <button
                mat-icon-button
                type="button"
                class="player-controls__button"
                data-test-id="player-controls-video-fit"
                [class.player-controls__button--modified]="
                    mode() !== 'original'
                "
                [matMenuTriggerFor]="menu"
                [attr.aria-label]="
                    ('PLAYER_VIDEO_FIT.TITLE' | translate) +
                    ': ' +
                    (label() | translate)
                "
                [attr.aria-pressed]="mode() !== 'original'"
                [matTooltip]="label() | translate"
                (menuOpened)="menuOpen.emit(true)"
                (menuClosed)="menuOpen.emit(false)"
            >
                <mat-icon>aspect_ratio</mat-icon>
            </button>
            <mat-menu #menu="matMenu">
                @for (option of modes; track option) {
                    <button
                        mat-menu-item
                        role="menuitemradio"
                        [attr.aria-checked]="mode() === option"
                        (click)="fit.select(option)"
                    >
                        <mat-icon>{{
                            mode() === option
                                ? 'radio_button_checked'
                                : 'radio_button_unchecked'
                        }}</mat-icon>
                        <span>{{
                            'PLAYER_VIDEO_FIT.' + option.toUpperCase()
                                | translate
                        }}</span>
                    </button>
                }
            </mat-menu>
        }
    `,
    styles: `
        :host {
            display: contents;
        }
        :host.floating {
            display: block;
            position: absolute;
            top: 8px;
            right: 8px;
            z-index: 5;
            background: rgba(12, 16, 23, 0.86);
        }
        button[mat-icon-button] {
            --mat-icon-button-state-layer-size: 40px;
            --mat-icon-button-container-shape: 12px;
            color: var(--pc-text, #e7ecf3);
            app-region: no-drag;
        }
        button[mat-icon-button].player-controls__button--modified {
            color: var(--pc-accent-violet, #b599ff);
        }
        button:focus-visible {
            outline: 2px solid var(--pc-text, #e7ecf3);
            outline-offset: -2px;
        }
    `,
})
export class PlayerVideoFitComponent {
    private readonly host =
        inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    readonly surface = input<HTMLElement | null>(null);
    readonly owner = input<HTMLElement | null>(null);
    readonly floating = input(false);
    readonly menuOpen = output<boolean>();
    readonly modes: readonly VideoFitMode[] = ['original', 'crop', 'stretch'];
    readonly fit = new WebVideoFitController();
    readonly mode = this.fit.mode;
    readonly video = signal<HTMLVideoElement | null>(null);
    readonly label = computed(
        () => `PLAYER_VIDEO_FIT.${this.mode().toUpperCase()}`
    );

    constructor() {
        effect(() => {
            // Vendor fullscreen owns the tech video's parent, not the Angular shell.
            const parent = this.video()?.parentElement;
            if (
                this.floating() &&
                parent &&
                this.host.parentElement !== parent
            ) {
                parent.append(this.host);
            }
        });
        effect(() => {
            const owner = this.owner() ?? this.surface();
            untracked(() => this.fit.setOwner(owner));
        });
        effect((onCleanup) => {
            const surface = this.surface();
            if (!surface) return;
            const sync = () => this.video.set(surface.querySelector('video'));
            sync();
            const observer = new MutationObserver(sync);
            observer.observe(surface, { childList: true, subtree: true });
            onCleanup(() => observer.disconnect());
        });
        effect((onCleanup) => {
            const video = this.video();
            if (!video) return;
            untracked(() => this.fit.attach(video));
            onCleanup(() => this.fit.detach());
        });
    }
}

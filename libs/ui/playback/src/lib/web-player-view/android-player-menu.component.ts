import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    inject,
} from '@angular/core';
import { CdkMonitorFocus, type FocusOrigin } from '@angular/cdk/a11y';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import { ANDROID_PLAYBACK_ACTIONS } from '../player-controls/android-playback-actions';

@Component({
    selector: 'app-android-player-menu',
    templateUrl: './android-player-menu.component.html',
    styleUrl: './android-player-menu.component.scss',
    imports: [
        CdkMonitorFocus,
        MatButtonModule,
        MatIconModule,
        MatMenuModule,
        TranslatePipe,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AndroidPlayerMenuComponent {
    readonly actions = inject(ANDROID_PLAYBACK_ACTIONS);
    private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
    private focusOrigin: FocusOrigin = null;

    onFocusChange(origin: FocusOrigin): void {
        this.focusOrigin = origin;
        const focusPins = origin === 'keyboard' || origin === 'program';
        if (this.noHover) {
            // A remote keeps focus on this button the whole session, so never
            // pin: let the controls auto-hide, and let a keyboard/program focus
            // land reveal them and re-arm the idle hide instead.
            this.actions.engaged.set(false);
            if (focusPins) this.actions.revealPulse.update((n) => n + 1);
        } else {
            this.actions.engaged.set(focusPins);
        }
        this.releasePointerFocus();
    }

    // A remote press on the menu button reveals the controls and re-arms the
    // idle hide, matching the control bar. It must not pin, and it clears any
    // stale `engaged` latched from an early hover-capable reading of matchMedia.
    // While the controls are hidden the press only brings them back: it must not
    // also open the menu behind the invisible button.
    onKeyDown(event: KeyboardEvent): void {
        if (!this.noHover) return;
        if (!this.actions.controlsVisible()) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
        this.actions.engaged.set(false);
        this.actions.revealPulse.update((n) => n + 1);
    }

    /**
     * Read live, never cached: an Android TV WebView can report a hover-capable
     * pointer during early init and settle on `hover: none` only afterwards, so
     * a cached value can stick and pin the controls open on the remote.
     */
    private get noHover(): boolean {
        return (
            typeof window !== 'undefined' &&
            window.matchMedia?.('(hover: none)').matches === true
        );
    }

    onMenuClosed(): void {
        this.actions.menuOpen.set(false);
        this.releasePointerFocus();
    }

    // Return pointer focus to the video after Material closes the menu.
    // Preserve keyboard/remote focus and focus owned by a native handoff.
    private releasePointerFocus(): void {
        queueMicrotask(() => {
            if (
                !this.actions.menuOpen() &&
                !this.actions.pending() &&
                (this.focusOrigin === 'mouse' || this.focusOrigin === 'touch')
            ) {
                const host = this.host.nativeElement;
                host.closest('app-web-player-view')
                    ?.querySelector('video')
                    ?.focus({ preventScroll: true });
                host.querySelector<HTMLButtonElement>(
                    '[data-tv-player-menu]'
                )?.blur();
            }
        });
    }
}

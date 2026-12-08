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
        this.actions.engaged.set(origin === 'keyboard' || origin === 'program');
        this.releasePointerFocus();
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
                host.querySelector<HTMLButtonElement>('[data-tv-player-menu]')
                    ?.blur();
            }
        });
    }
}

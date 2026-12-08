import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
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
    private focusOrigin: FocusOrigin = null;

    onFocusChange(origin: FocusOrigin, trigger: HTMLButtonElement): void {
        this.focusOrigin = origin;
        this.actions.engaged.set(origin === 'keyboard' || origin === 'program');
        this.releasePointerFocus(trigger);
    }

    onMenuClosed(trigger: HTMLButtonElement): void {
        this.actions.menuOpen.set(false);
        this.releasePointerFocus(trigger);
    }

    // Focus monitoring can notify after menuClosed. Handle either order,
    // retaining focus while a native handoff owns the trigger.
    private releasePointerFocus(trigger: HTMLButtonElement): void {
        if (
            !this.actions.menuOpen() &&
            !this.actions.pending() &&
            (this.focusOrigin === 'mouse' || this.focusOrigin === 'touch')
        ) {
            trigger.blur();
        }
    }
}

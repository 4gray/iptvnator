import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import { ANDROID_PLAYBACK_ACTIONS } from '../player-controls/android-playback-actions';

@Component({
    selector: 'app-android-player-menu',
    templateUrl: './android-player-menu.component.html',
    styleUrl: './android-player-menu.component.scss',
    imports: [MatButtonModule, MatIconModule, MatMenuModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AndroidPlayerMenuComponent {
    readonly actions = inject(ANDROID_PLAYBACK_ACTIONS);
}

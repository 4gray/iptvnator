import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    afterRenderEffect,
    inject,
    input,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { formatTime } from './controls-format.utils';
import type { ControlsScenes } from './controls-scenes';

/**
 * The dock's "Scenes" button and its list of the file's chapters: start
 * time, name, and the one playing now. Picking a row seeks there and leaves
 * the list open, so several scenes can be tried in a row.
 */
@Component({
    selector: 'app-player-scene-list',
    templateUrl: './player-scene-list.component.html',
    styleUrl: './player-scene-list.component.scss',
    imports: [MatButtonModule, MatIconModule, MatTooltipModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlayerSceneListComponent {
    readonly scenes = input.required<ControlsScenes>();
    readonly formatTime = formatTime;
    private readonly list = viewChild<ElementRef<HTMLElement>>('list');

    constructor() {
        // Opening the list shows where the viewer is. `list()` changes only
        // then, so playback moving on never scrolls a list being read.
        afterRenderEffect(() => {
            const list = this.list()?.nativeElement;
            const row = list?.querySelector<HTMLElement>('[aria-current]');
            if (list && row) {
                list.scrollTop =
                    row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
            }
        });
        // A new file without scenes removes the button: an open list must
        // not keep the controls pinned.
        inject(DestroyRef).onDestroy(() => this.scenes().closeList());
    }
}

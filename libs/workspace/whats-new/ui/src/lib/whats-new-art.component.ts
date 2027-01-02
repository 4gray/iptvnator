import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import type { WhatsNewArt } from './whats-new.content';

/**
 * The picture of a novelty, drawn from small copies of the app's own controls
 * in theme tokens, so it follows every theme and needs no image files. It
 * fills the height of its host. Decorative: the title and text say the same.
 */
@Component({
    selector: 'app-whats-new-art',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatIconModule, TranslatePipe],
    templateUrl: './whats-new-art.component.html',
    styleUrl: './whats-new-art.component.scss',
    host: { 'aria-hidden': 'true' },
})
export class WhatsNewArtComponent {
    readonly art = input.required<WhatsNewArt>();

    /** Made-up names; never use a real provider here. */
    protected readonly copies = [
        { source: 'Harbor TV', quality: '4K' },
        { source: 'Pier Portal', quality: 'HD' },
        { source: 'Birch TV', quality: 'HD' },
    ];

    /** Background, panel, text and accent of four of the themes. */
    protected readonly themes = [
        ['#1e1e2e', '#313244', '#cdd6f4', '#cba6f7'],
        ['#2e3440', '#3b4252', '#eceff4', '#88c0d0'],
        ['#282828', '#3c3836', '#ebdbb2', '#fabd2f'],
        ['#faf4ed', '#fffaf3', '#575279', '#d7827e'],
    ];
}

import {
    ChangeDetectionStrategy,
    Component,
    input,
    signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
    ONLINE_SUBTITLE_LANGUAGES,
    PlayerOnlineSubtitle,
    PlayerOnlineSubtitlesSource,
} from './player-online-subtitles.model';

type SearchStatus = 'idle' | 'searching' | 'done' | 'error';

/**
 * "Search OpenSubtitles" inside the subtitle group of the settings panel:
 * a collapsed action that expands into a query field, a language picker
 * and the result list. Choosing a result downloads and loads it.
 */
@Component({
    selector: 'app-player-online-subtitles',
    templateUrl: './player-online-subtitles.component.html',
    styleUrl: './player-online-subtitles.component.scss',
    imports: [MatIconModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { class: 'player-online-subtitles' },
})
export class PlayerOnlineSubtitlesComponent {
    readonly source = input.required<PlayerOnlineSubtitlesSource>();

    readonly languages = ONLINE_SUBTITLE_LANGUAGES;
    readonly open = signal(false);
    readonly query = signal('');
    readonly language = signal('eng');
    readonly status = signal<SearchStatus>('idle');
    readonly results = signal<PlayerOnlineSubtitle[]>([]);
    readonly loadingId = signal<string | null>(null);
    readonly loadedId = signal<string | null>(null);
    readonly loadFailedId = signal<string | null>(null);

    /** Guards against a slow search overwriting a newer one. */
    private searchGeneration = 0;

    toggle(): void {
        if (this.open()) {
            this.open.set(false);
            return;
        }
        this.open.set(true);
        if (this.status() === 'idle') {
            const source = this.source();
            this.query.set(source.defaultQuery());
            this.language.set(source.defaultLanguage());
            if (this.query()) {
                void this.search();
            }
        }
    }

    onQueryInput(event: Event): void {
        this.query.set((event.target as HTMLInputElement).value);
    }

    onLanguageChange(event: Event): void {
        this.language.set((event.target as HTMLSelectElement).value);
        void this.search();
    }

    async search(): Promise<void> {
        const query = this.query().trim();
        if (!query) {
            return;
        }
        const generation = ++this.searchGeneration;
        this.status.set('searching');
        this.results.set([]);
        try {
            const results = await this.source().search(query, this.language());
            if (generation !== this.searchGeneration) {
                return;
            }
            this.results.set(results);
            this.status.set('done');
        } catch {
            if (generation === this.searchGeneration) {
                this.status.set('error');
            }
        }
    }

    async choose(subtitle: PlayerOnlineSubtitle): Promise<void> {
        if (this.loadingId()) {
            return;
        }
        this.loadingId.set(subtitle.id);
        this.loadFailedId.set(null);
        try {
            const loaded = await this.source().load(subtitle);
            if (loaded) {
                this.loadedId.set(subtitle.id);
            } else {
                this.loadFailedId.set(subtitle.id);
            }
        } catch {
            this.loadFailedId.set(subtitle.id);
        } finally {
            this.loadingId.set(null);
        }
    }

    /** `2025 · 24 fps · 7,122 downloads` style secondary line. */
    meta(subtitle: PlayerOnlineSubtitle): string {
        const parts: string[] = [];
        const name = subtitle.movieName.replace(/"/g, '');
        parts.push(
            subtitle.movieYear ? `${name} (${subtitle.movieYear})` : name
        );
        if (subtitle.fps) {
            parts.push(`${subtitle.fps} fps`);
        }
        parts.push(`↓ ${subtitle.downloads.toLocaleString()}`);
        if (subtitle.hearingImpaired) {
            parts.push('HI');
        }
        return parts.join(' · ');
    }
}

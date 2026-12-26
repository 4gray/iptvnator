import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
    TranslateLoader,
    TranslateModule,
    TranslateService,
} from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import { VodSourceDescriptor } from '@iptvnator/shared/interfaces';
import { VodSourcesMenuComponent } from './vod-sources-menu.component';

class FakeTranslateLoader implements TranslateLoader {
    getTranslation(): Observable<Record<string, unknown>> {
        return of({
            PORTALS: {
                MULTI_SOURCE: {
                    SOURCE: 'Source',
                    SOURCES_FOR: 'Sources for “{{title}}”',
                    MATCHED_BY_TMDB: 'Matched by TMDB',
                    MATCHED_BY_TITLE: 'Matched by title',
                    MATCH_BY_TITLE: 'By title',
                    AUTO_FAILOVER: 'Auto-switch on error',
                    PLAYING: 'Playing',
                    CURRENT: 'Current',
                    PLAY_FROM_SOURCE: 'Play from this source',
                    PIN_SOURCE: 'Make this the main source',
                    UNPIN_SOURCE: 'Unpin this source',
                    CHECK: 'Check',
                    CHECK_TOOLTIP: 'Check availability',
                    PROBE_OK: 'Available',
                    PROBE_FAIL: 'Unavailable',
                    PROBE_CHECKING: 'Checking',
                    OPEN_SOURCES: 'Show alternative sources',
                    CHECK_ALL: 'Check all',
                    FILTER_PLACEHOLDER: 'Filter by playlist',
                    NO_MATCHES: 'No playlists match that filter',
                    VERSIONS: '{{count}} versions',
                    FROM_TITLE: '{{value}}, from the title',
                    FILTER_ALL: 'All',
                    FILTER_AVAILABLE: 'Available',
                    FILTER_HD: 'HD+',
                    ALL_LANGUAGES: 'All languages',
                    LANGUAGE: 'Language',
                    SHOWING_OF_TOTAL: '{{visible}} of {{total}}',
                },
            },
        });
    }
}

function createSource(
    overrides: Partial<VodSourceDescriptor> = {}
): VodSourceDescriptor {
    return {
        id: 'playlist-1:xtream:42',
        playlistId: 'playlist-1',
        playlistName: 'SharkTV',
        portalType: 'xtream',
        contentId: 42,
        rawTitle: 'Dune Part Two 2160p',
        matchConfidence: 'exact',
        year: 2024,
        isActive: false,
        isPinned: false,
        isTried: false,
        probe: { status: 'idle' },
        ...overrides,
    };
}

describe('VodSourcesMenuComponent', () => {
    let fixture: ComponentFixture<VodSourcesMenuComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                VodSourcesMenuComponent,
                TranslateModule.forRoot({
                    loader: {
                        provide: TranslateLoader,
                        useClass: FakeTranslateLoader,
                    },
                }),
            ],
        }).compileComponents();

        const translate = TestBed.inject(TranslateService);
        translate.setDefaultLang('en');
        translate.use('en');

        fixture = TestBed.createComponent(VodSourcesMenuComponent);
    });

    function render(sources: VodSourceDescriptor[]): void {
        fixture.componentRef.setInput('sources', sources);
        fixture.detectChanges();
    }

    /** Metadata tags only — the actionable check chip is not a value. */
    function tagTexts(): string[] {
        return fixture.debugElement
            .queryAll(By.css('.source-tag:not(.source-tag--action)'))
            .map((tag) => (tag.nativeElement.textContent ?? '').trim());
    }

    function checkChip() {
        return fixture.debugElement.query(By.css('.source-tag--action'));
    }

    it('renders a stated value as a plain tag, without the guess marker', () => {
        render([
            createSource({
                quality: { value: '1080p', provenance: 'api' },
            }),
        ]);

        const qualityTag = tagTexts().find((text) => text.includes('1080p'));
        expect(qualityTag).toBeDefined();
        expect(qualityTag).not.toContain('~');
        expect(
            fixture.debugElement.queryAll(By.css('.source-tag--warn')).length
        ).toBe(0);
    });

    it('says in words that a parsed value comes from the title', () => {
        render([
            createSource({
                quality: { value: '2160p', provenance: 'parsed' },
            }),
        ]);

        const warnTags = fixture.debugElement.queryAll(
            By.css('.source-tag--warn')
        );
        expect(warnTags.length).toBe(1);

        const text = (warnTags[0].nativeElement.textContent ?? '').trim();
        expect(text).toBe('4K, from the title');
    });

    it('puts every guess of a row behind one note, after the facts', () => {
        render([
            createSource({
                quality: { value: '2160p', provenance: 'parsed' },
                codec: { value: 'HEVC', provenance: 'parsed' },
                container: { value: 'mkv', provenance: 'api' },
            }),
        ]);

        expect(tagTexts()).toEqual(['MKV', '4K HEVC, from the title']);
    });

    it('renders no tag for an unknown field and offers the check chip instead', () => {
        render([
            createSource({
                quality: undefined,
                codec: undefined,
                container: { value: 'mkv', provenance: 'api' },
                audio: undefined,
                probe: { status: 'ok', latencyMs: 120 },
            }),
        ]);

        const texts = tagTexts().join(' | ');
        expect(texts).not.toContain('unknown');
        expect(texts).not.toContain('—');
        // The one known field and the probe outcome, nothing else.
        expect(tagTexts().length).toBe(2);
        expect(checkChip()).not.toBeNull();
    });

    it('never renders an unchecked probe as offline and keeps offering the check', () => {
        render([
            createSource({
                quality: { value: '1080p', provenance: 'api' },
                codec: { value: 'h264', provenance: 'api' },
                container: { value: 'mkv', provenance: 'api' },
                audio: { value: 'rus', provenance: 'api' },
                probe: { status: 'unknown' },
            }),
        ]);

        expect(
            fixture.debugElement.queryAll(By.css('.source-tag--bad')).length
        ).toBe(0);
        expect(tagTexts().join(' | ')).not.toContain('unavailable');
        expect(checkChip()).not.toBeNull();
    });

    it('renders a successful probe with its latency in seconds', () => {
        render([
            createSource({
                quality: { value: '1080p', provenance: 'api' },
                codec: { value: 'h264', provenance: 'api' },
                container: { value: 'mkv', provenance: 'api' },
                audio: { value: 'rus', provenance: 'api' },
                probe: { status: 'ok', latencyMs: 400 },
            }),
        ]);

        const okTag = fixture.debugElement.query(By.css('.source-tag--ok'));
        expect(okTag).not.toBeNull();

        const text = (okTag.nativeElement.textContent ?? '').trim();
        expect(text).toContain('Available');
        expect(text).toContain('0.4s');
        // Nothing left unknown, so the check chip stands down.
        expect(checkChip()).toBeNull();
    });

    it('orders tags quality → codec → container → audio → probe', () => {
        render([
            createSource({
                quality: { value: '2160p', provenance: 'api' },
                codec: { value: 'hevc', provenance: 'api' },
                container: { value: 'mp4', provenance: 'api' },
                audio: { value: 'dub', provenance: 'api' },
                probe: { status: 'ok', latencyMs: 400 },
            }),
        ]);

        const texts = tagTexts();
        expect(texts.slice(0, 4)).toEqual(['4K', 'hevc', 'MP4', 'dub']);
        expect(texts[4]).toContain('Available');
        expect(texts.length).toBe(5);
    });

    it('flags a fuzzy match in words, with the year that disambiguates it', () => {
        render([
            createSource({
                matchConfidence: 'fuzzy',
                year: 2024,
                quality: { value: '720p', provenance: 'api' },
            }),
        ]);

        const warnTag = fixture.debugElement.query(By.css('.source-tag--warn'));
        expect(warnTag).not.toBeNull();

        const text = (warnTag.nativeElement.textContent ?? '').trim();
        expect(text).toContain('By title');
        expect(text).toContain('2024');
    });

    it('emits the toggled state when the footer switch is flipped', () => {
        render([createSource()]);

        const emitted: boolean[] = [];
        fixture.componentInstance.autoFailoverToggled.subscribe(
            (value: boolean) => emitted.push(value)
        );

        const toggle = fixture.debugElement.query(
            By.css('.sources-menu__toggle button[role="switch"]')
        );
        expect(toggle).not.toBeNull();

        toggle.nativeElement.click();
        fixture.detectChanges();

        expect(emitted).toEqual([true]);
    });

    it('drops the footer switch on a player that cannot report failures', () => {
        // MPV, VLC and Embedded MPV never raise the playback diagnostic that
        // drives failover, so the switch there promises something that can
        // never happen.
        render([createSource()]);
        fixture.componentRef.setInput('autoFailoverSupported', false);
        fixture.detectChanges();

        expect(
            fixture.debugElement.query(By.css('.sources-menu__toggle'))
        ).toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain(
            'Auto-switch on error'
        );
    });

    it('badges the active row as Playing only while a player is running', () => {
        // Discovery marks a source active the moment the page opens, and the
        // row keeps that state after the player is closed — so an
        // unconditional "Playing" badge is a claim about nothing.
        render([createSource({ isActive: true })]);

        const badge = () =>
            (
                fixture.debugElement.query(By.css('.source-row__badge'))
                    ?.nativeElement.textContent ?? ''
            ).trim();

        expect(badge()).toContain('Current');

        fixture.componentRef.setInput('playbackLive', true);
        fixture.detectChanges();

        expect(badge()).toContain('Playing');
    });

    describe('filter chips', () => {
        function chipByText(text: string) {
            return fixture.debugElement
                .queryAll(By.css('.filter-chip'))
                .find((chip) =>
                    (chip.nativeElement.textContent ?? '').includes(text)
                );
        }

        function rowNames(): string[] {
            return fixture.debugElement
                .queryAll(By.css('.source-row__name'))
                .map((el) => (el.nativeElement.textContent ?? '').trim());
        }

        it('HD+ keeps only groups with a copy at 1080p or better', () => {
            render([
                createSource({
                    id: 'a:xtream:1',
                    playlistId: 'a',
                    playlistName: 'HD Portal',
                    quality: { value: '1080p', provenance: 'api' },
                }),
                createSource({
                    id: 'b:xtream:2',
                    playlistId: 'b',
                    playlistName: 'SD Portal',
                    quality: { value: '720p', provenance: 'api' },
                }),
            ]);

            chipByText('HD+')?.nativeElement.click();
            fixture.detectChanges();

            expect(rowNames()).toEqual(['HD Portal']);
            expect(fixture.nativeElement.textContent).toContain('1 of 2');
        });

        it('activating Available with no verdicts anywhere runs check-all', () => {
            const checked: string[] = [];
            fixture.componentInstance.checkRequested.subscribe((id: string) =>
                checked.push(id)
            );
            render([
                createSource({ id: 'a:xtream:1', playlistId: 'a' }),
                createSource({
                    id: 'b:xtream:2',
                    playlistId: 'b',
                    probe: { status: 'unknown' },
                }),
            ]);

            chipByText('Available')?.nativeElement.click();
            fixture.detectChanges();

            expect(checked).toEqual(['a:xtream:1', 'b:xtream:2']);
        });

        it('does not re-run check-all once any verdict exists', () => {
            const checked: string[] = [];
            fixture.componentInstance.checkRequested.subscribe((id: string) =>
                checked.push(id)
            );
            render([
                createSource({
                    id: 'a:xtream:1',
                    playlistId: 'a',
                    probe: { status: 'ok', latencyMs: 90 },
                }),
                createSource({ id: 'b:xtream:2', playlistId: 'b' }),
            ]);

            chipByText('Available')?.nativeElement.click();
            fixture.detectChanges();

            expect(checked).toEqual([]);
            // Only the verified source survives the filter.
            expect(
                fixture.debugElement.queryAll(By.css('app-vod-source-row'))
                    .length
            ).toBe(1);
        });

        function languageTrigger(): HTMLButtonElement {
            return fixture.debugElement.query(By.css('.sources-menu__lang'))
                .nativeElement;
        }

        /** Opens the language menu; its rows render in the overlay. */
        function openLanguageMenu(): HTMLButtonElement[] {
            languageTrigger().click();
            fixture.detectChanges();
            return Array.from(
                document.querySelectorAll<HTMLButtonElement>(
                    '.sources-language-menu [role="menuitemradio"]'
                )
            );
        }

        const rowText = (row: HTMLElement) =>
            (row.textContent ?? '').replace('check', '').trim();

        it('offers the parsed title prefixes in a radio menu and filters by the chosen one', () => {
            render([
                createSource({
                    id: 'a:xtream:1',
                    playlistId: 'a',
                    playlistName: 'English Portal',
                    rawTitle: 'EN| Dune (2021)',
                }),
                createSource({
                    id: 'b:xtream:2',
                    playlistId: 'b',
                    playlistName: 'Russian Portal',
                    rawTitle: 'RU| Дюна (2021)',
                }),
            ]);

            // No native select: a chip trigger named with what it picks.
            expect(fixture.nativeElement.querySelector('select')).toBeNull();
            const trigger = languageTrigger();
            expect(trigger.getAttribute('aria-label')).toBe(
                'Language: All languages'
            );
            expect(trigger.classList).not.toContain('filter-chip--on');

            let rows = openLanguageMenu();
            expect(rows.map(rowText)).toEqual(['All languages', 'EN', 'RU']);
            expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual(
                ['true', 'false', 'false']
            );

            rows[2].click();
            fixture.detectChanges();

            expect(rowNames()).toEqual(['Russian Portal']);
            expect(trigger.getAttribute('aria-label')).toBe('Language: RU');
            expect(trigger.textContent).toContain('RU');
            expect(trigger.classList).toContain('filter-chip--on');

            rows = openLanguageMenu();
            expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual(
                ['false', 'false', 'true']
            );
            rows[0].click();
            fixture.detectChanges();
            expect(rowNames()).toEqual(['English Portal', 'Russian Portal']);
        });

        it('offers a category-derived language when the title has no prefix', () => {
            render([
                createSource({
                    id: 'a:xtream:1',
                    playlistId: 'a',
                    playlistName: 'German Portal',
                    rawTitle: 'Der Film (2021)',
                    categoryLanguage: 'DE',
                }),
                createSource({
                    id: 'b:xtream:2',
                    playlistId: 'b',
                    playlistName: 'Bare Portal',
                    rawTitle: 'Der Film',
                }),
            ]);

            const rows = openLanguageMenu();
            expect(rows.map(rowText)).toEqual(['All languages', 'DE']);

            rows[1].click();
            fixture.detectChanges();

            expect(rowNames()).toEqual(['German Portal']);
        });

        it('the All chip resets every filter and restores the full list', () => {
            render([
                createSource({
                    id: 'a:xtream:1',
                    playlistId: 'a',
                    quality: { value: '1080p', provenance: 'api' },
                }),
                createSource({ id: 'b:xtream:2', playlistId: 'b' }),
            ]);

            chipByText('HD+')?.nativeElement.click();
            fixture.detectChanges();
            expect(
                fixture.debugElement.queryAll(By.css('app-vod-source-row'))
                    .length
            ).toBe(1);

            chipByText('All')?.nativeElement.click();
            fixture.detectChanges();
            expect(
                fixture.debugElement.queryAll(By.css('app-vod-source-row'))
                    .length
            ).toBe(2);
            expect(fixture.nativeElement.textContent).not.toContain('of 2');
        });
    });

    describe('copies expansion', () => {
        const primaryCopy = createSource({
            id: 'a:xtream:1',
            playlistId: 'a',
            playlistName: 'Shark Portal',
            rawTitle: 'EN| Night of the Living Dead (1968)',
            quality: { value: '720p', provenance: 'api' },
            container: { value: 'mp4', provenance: 'api' },
            isActive: true,
        });
        const hdCopy = createSource({
            id: 'a:xtream:2',
            playlistId: 'a',
            playlistName: 'Shark Portal',
            rawTitle: 'RU| Ночь живых мертвецов (1968)',
            quality: { value: '1080p', provenance: 'api' },
            container: { value: 'mp4', provenance: 'api' },
        });

        it('lists every copy with a language chip and the raw stream title', () => {
            render([primaryCopy, hdCopy]);

            const copies = fixture.debugElement.queryAll(
                By.css('app-vod-source-copy-row')
            );
            expect(copies.length).toBe(2);

            const langs = fixture.debugElement
                .queryAll(By.css('.copy-row__lang'))
                .map((el) => el.nativeElement.textContent.trim());
            expect(langs).toEqual(['EN', 'RU']);

            const titles = fixture.debugElement
                .queryAll(By.css('.copy-row__title'))
                .map((el) => el.nativeElement.textContent.trim());
            expect(titles).toEqual([
                'EN| Night of the Living Dead (1968)',
                'RU| Ночь живых мертвецов (1968)',
            ]);
            // The playlist names itself once, on the parent row.
            const nameCount = fixture.debugElement.queryAll(
                By.css('.source-row__name')
            ).length;
            expect(nameCount).toBe(1);
        });

        it('shows only tags that differ from the parent copy', () => {
            render([primaryCopy, hdCopy]);

            const copyTags = fixture.debugElement
                .queryAll(By.css('app-vod-source-copy-row .source-tag'))
                .map((el) => (el.nativeElement.textContent ?? '').trim());
            // The HD copy differs in quality only, so the shared container is
            // left out; the parent's own copy keeps its quality to compare.
            expect(copyTags).toEqual(['720p', '1080p']);
        });

        it('marks the copy in use once: on its own line, or on the row when closed', () => {
            render([primaryCopy, hdCopy]);

            const marks = () =>
                ['.source-row__badge', '.copy-row__badge'].map(
                    (selector) =>
                        fixture.debugElement.queryAll(By.css(selector)).length
                );
            expect(marks()).toEqual([0, 1]);

            fixture.debugElement
                .query(By.css('.sources-menu__variants-toggle'))
                .nativeElement.click();
            fixture.detectChanges();
            expect(marks()).toEqual([1, 0]);
        });

        it('opens the playlist in use and leaves the others collapsed', () => {
            const other = { ...hdCopy, playlistId: 'b', isActive: false };
            render([
                primaryCopy,
                hdCopy,
                { ...other, id: 'b:xtream:1' },
                { ...other, id: 'b:xtream:2' },
            ]);
            const toggles = fixture.debugElement
                .queryAll(By.css('.sources-menu__variants-toggle'))
                .map((el) => el.nativeElement as HTMLButtonElement);
            const states = () =>
                toggles.map((el) => el.getAttribute('aria-expanded'));
            expect(states()).toEqual(['true', 'false']);

            toggles.forEach((toggle) => toggle.click());
            fixture.detectChanges();
            expect(states()).toEqual(['false', 'true']);
        });

        it('pins the exact copy that was clicked', () => {
            const pinned: string[] = [];
            fixture.componentInstance.pinRequested.subscribe((id: string) =>
                pinned.push(id)
            );
            render([primaryCopy, { ...hdCopy, isPinned: true }]);

            const pins = fixture.debugElement
                .queryAll(By.css('.copy-row__action[aria-pressed]'))
                .map((el) => el.nativeElement as HTMLButtonElement);
            expect(pins.map((pin) => pin.getAttribute('aria-pressed'))).toEqual(
                ['false', 'true']
            );
            pins[1].click();
            expect(pinned).toEqual(['a:xtream:2']);
        });

        it('plays the exact copy that was clicked', () => {
            const played: string[] = [];
            fixture.componentInstance.playRequested.subscribe((id: string) =>
                played.push(id)
            );
            render([primaryCopy, hdCopy]);

            fixture.debugElement
                .queryAll(By.css('.copy-row__action--play'))[1]
                .nativeElement.click();

            expect(played).toEqual(['a:xtream:2']);
        });
    });

    it('closes the list with the playlists that do not answer', () => {
        const row = (id: string, more: Partial<VodSourceDescriptor> = {}) =>
            createSource({
                id: `${id}:xtream:1`,
                playlistId: id,
                playlistName: id,
                isActive: false,
                probe: { status: 'idle' },
                ...more,
            });
        const bad = { reachability: 'bad', reason: 'timeout' } as const;
        render([
            row('dead', { playlistStatus: bad }),
            row('expired', { playlistStatus: { reachability: 'expired' } }),
            row('reached', {
                playlistStatus: bad,
                probe: { status: 'ok' },
            }),
            row('playing', { playlistStatus: bad, isActive: true }),
        ]);

        const list = fixture.nativeElement.querySelector(
            '.sources-menu__list'
        ) as HTMLElement;
        const order = [
            ...list.querySelectorAll(
                '.source-row__name, .sources-menu__section'
            ),
        ].map((element) => element.textContent?.trim());
        expect(order).toEqual([
            'reached',
            'playing',
            'WORKSPACE.SOURCES.STATUS_BAD',
            'dead',
            'expired',
        ]);
        expect(list.textContent).toContain('SOURCE_HEALTH.REASON.timeout');
        expect(list.textContent).toContain('SOURCE_HEALTH.REASON.expired');
    });

    it('shows the match kind in the header, or the resume label when given', () => {
        fixture.componentRef.setInput('sources', [createSource()]);
        fixture.componentRef.setInput('matchKind', 'tmdb');
        fixture.detectChanges();

        const hint = fixture.debugElement.query(By.css('.sources-menu__hint'));
        expect(hint.nativeElement.textContent.trim()).toBe('Matched by TMDB');

        fixture.componentRef.setInput(
            'resumeLabel',
            'timecode will be kept · 0:42:18'
        );
        fixture.detectChanges();

        expect(hint.nativeElement.textContent.trim()).toBe(
            'timecode will be kept · 0:42:18'
        );
    });
});

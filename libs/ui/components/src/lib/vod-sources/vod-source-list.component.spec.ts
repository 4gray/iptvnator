import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { VodSourceDescriptor } from '@iptvnator/shared/interfaces';
import {
    revealVodSourceList,
    VodSourceListComponent,
} from './vod-source-list.component';

let nextId = 0;

function copy(
    playlist: string,
    overrides: Partial<VodSourceDescriptor> = {}
): VodSourceDescriptor {
    const contentId = ++nextId;
    return {
        id: `${playlist}:xtream:${contentId}`,
        playlistId: playlist,
        playlistName: playlist,
        portalType: 'xtream',
        contentId,
        rawTitle: 'Example Movie',
        matchConfidence: 'exact',
        year: null,
        isActive: false,
        isPinned: false,
        isTried: false,
        probe: { status: 'idle' },
        ...overrides,
    };
}

const parsed = (value: string) => ({ value, provenance: 'parsed' as const });
const stated = (value: string) => ({ value, provenance: 'api' as const });

describe('VodSourceListComponent', () => {
    let fixture: ComponentFixture<VodSourceListComponent>;
    let host: HTMLElement;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [VodSourceListComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            EPG: { TIMELINE: { WATCH: 'Watch' } },
            PORTALS: {
                MULTI_SOURCE: {
                    WHERE_TO_WATCH: 'Where to watch',
                    NOTHING_KNOWN: 'Quality and language unknown',
                    SHOW_MORE: 'Show {{count}} more',
                    SHOW_LESS: 'Show less',
                    FROM_TITLE: '{{value}}, from the title',
                    CHECK: 'Check',
                    CHECK_ALL: 'Check all',
                    CURRENT: 'Current',
                    PLAYING: 'Playing',
                    PIN_SOURCE: 'Make this the main source',
                },
            },
            SOURCE_HEALTH: { REASON: { network: 'No connection' } },
            WORKSPACE: { SOURCES: { STATUS_BAD: 'Not responding' } },
        });
        translate.use('en');
        fixture = TestBed.createComponent(VodSourceListComponent);
        host = fixture.nativeElement as HTMLElement;
        document.body.append(host);
    });

    afterEach(() => host.remove());

    function render(
        sources: VodSourceDescriptor[],
        currentId: string | null = sources[0].id
    ): void {
        fixture.componentRef.setInput('sources', sources);
        fixture.componentRef.setInput('currentId', currentId);
        fixture.detectChanges();
    }

    const rows = () => [
        ...host.querySelectorAll<HTMLElement>('app-vod-source-list-row'),
    ];
    const text = (element: Element | null | undefined) =>
        element?.textContent?.replace(/\s+/g, ' ').trim();
    const facts = (row: HTMLElement) =>
        text(row.querySelector('app-vod-source-facts'));
    const button = (root: HTMLElement, name: string) =>
        [...root.querySelectorAll('button')].find((candidate) =>
            text(candidate)?.includes(name)
        );

    it('keeps what the provider states apart from what the title suggests', () => {
        render([
            copy('Harbor', {
                rawTitle: 'DE| Example Movie',
                quality: stated('2160p'),
                codec: stated('HEVC'),
                container: stated('mkv'),
            }),
            copy('Birch', {
                rawTitle: 'EN| Example Movie 1080p',
                quality: parsed('1080p'),
            }),
            copy('Pier', { rawTitle: 'VIP| Example Movie' }),
        ]);

        expect(rows().map(facts)).toEqual([
            '4K, HEVC, MKV·German, from the title',
            '1080p, English, from the title',
            'Quality and language unknown',
        ]);
    });

    it('offers no second check to a source that states no facts', () => {
        const probe = { status: 'ok' as const };
        render([
            copy('Harbor', { probe }),
            copy('Box', { portalType: 'stalker', probe }),
        ]);

        expect(
            rows().map((row) => /Check|CHECK/.test(text(row) ?? ''))
        ).toEqual([true, false]);
    });

    it('puts the copy in use first and a playlist’s copies together', () => {
        const pinned = copy('Birch', { quality: parsed('1080p') });
        render(
            [
                copy('Harbor', { quality: parsed('720p') }),
                pinned,
                copy('Pier'),
                copy('Birch', { quality: parsed('2160p') }),
            ],
            pinned.id
        );

        expect(
            rows().map((row) => [
                text(row.querySelector('.copy__name')),
                row.querySelector('.copy__state') !== null,
            ])
        ).toEqual([
            ['Birch', true],
            ['Birch', false],
            ['Harbor', true],
            ['Pier', true],
        ]);
        expect(text(rows()[0])).toContain('Current');
        expect(button(rows()[0], 'Watch')).toBeUndefined();
        expect(button(rows()[1], 'Watch')).toBeDefined();

        fixture.componentRef.setInput('playbackLive', true);
        fixture.detectChanges();
        expect(text(rows()[0])).toContain('Playing');
    });

    it('shows the raw title only when two copies read the same', () => {
        render([
            copy('Harbor', { rawTitle: 'Example Movie A' }),
            copy('Harbor', { rawTitle: 'Example Movie B' }),
            copy('Harbor', {
                rawTitle: 'Example Movie 4K',
                quality: parsed('2160p'),
            }),
        ]);

        expect(
            rows().map((row) => text(row.querySelector('.copy__title')))
        ).toEqual(['Example Movie A', 'Example Movie B', undefined]);
    });

    it('lists five copies in full and folds a longer list', () => {
        const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
        render(names.slice(0, 5).map((name) => copy(name)));
        expect(rows()).toHaveLength(5);
        expect(button(host, 'more')).toBeUndefined();

        render(names.map((name) => copy(name)));
        expect(rows()).toHaveLength(4);
        button(host, 'Show 3 more')?.click();
        fixture.detectChanges();
        expect(rows()).toHaveLength(7);
        button(host, 'Show less')?.click();
        fixture.detectChanges();
        expect(rows()).toHaveLength(4);
    });

    it('folds the copies that do not answer on their own', () => {
        const playlistStatus = {
            reachability: 'bad',
            reason: 'network',
        } as VodSourceDescriptor['playlistStatus'];
        render([
            copy('Harbor'),
            ...['A', 'B', 'C', 'D', 'E', 'F'].map((name) =>
                copy(name, { playlistStatus })
            ),
        ]);
        expect(rows()).toHaveLength(1 + 4);

        button(host, 'Show 2 more')?.click();
        fixture.detectChanges();
        expect(rows()).toHaveLength(1 + 6);
    });

    it('sets playlists that do not answer apart, but never the copy in use', () => {
        const playlistStatus = {
            reachability: 'bad',
            reason: 'network',
        } as VodSourceDescriptor['playlistStatus'];
        const current = copy('Harbor', { playlistStatus });
        render(
            [
                copy('Lake', { playlistStatus }),
                current,
                copy('Birch', { probe: { status: 'ok' } }),
            ],
            current.id
        );

        const [answering, silent] = host.querySelectorAll('ul');
        const names = (list: Element) =>
            [...list.querySelectorAll('.copy__name')].map(text);
        expect(names(answering)).toEqual(['Harbor', 'Birch']);
        expect(names(silent)).toEqual(['Lake']);
        expect(
            text(host.querySelector('[data-test-id="sources-unreachable"]'))
        ).toBe('Not responding');
        expect(text(silent)).toContain('No connection');
        // The state is a hint: the copy can still be tried.
        expect(button(silent as HTMLElement, 'Watch')).toBeDefined();
    });

    it('checks every copy that lacks a verdict or facts, folded ones included', () => {
        const checked: string[] = [];
        fixture.componentInstance.checkRequested.subscribe((id) =>
            checked.push(id)
        );
        const sources = ['A', 'B', 'C', 'D', 'E', 'F'].map((name) =>
            copy(name)
        );
        sources[1].probe = { status: 'ok' };
        sources[1].container = { value: 'mkv', provenance: 'api' };
        // Its verdict is known from an earlier visit, its facts are not.
        sources[2].probe = { status: 'ok' };
        render(sources);

        button(host, 'Check all')?.click();
        expect(checked).toEqual(
            sources.filter((_, index) => index !== 1).map(({ id }) => id)
        );

        render(sources.slice(0, 2));
        expect(button(host, 'Check all')).toBeUndefined();
    });

    it('is brought into view and focused by the controls that lead to it', () => {
        render([copy('A'), copy('B')]);
        const list = host.querySelector('section') as HTMLElement;
        list.scrollIntoView = vi.fn();

        revealVodSourceList();

        expect(list.scrollIntoView).toHaveBeenCalled();
        expect(document.activeElement).toBe(list);
        expect(list.classList).toContain('copies--revealed');
    });
});

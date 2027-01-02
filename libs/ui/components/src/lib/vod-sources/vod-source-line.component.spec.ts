import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { VodSourceDescriptor } from '@iptvnator/shared/interfaces';
import { VodSourceLineComponent } from './vod-source-line.component';

function copy(playlist: string, contentId: number): VodSourceDescriptor {
    return {
        id: `${playlist}:xtream:${contentId}`,
        playlistId: playlist,
        playlistName: playlist,
        portalType: 'xtream',
        contentId,
        rawTitle: 'EN| Example Movie 4K',
        matchConfidence: 'exact',
        year: null,
        quality: { value: '2160p', provenance: 'parsed' },
        isActive: contentId === 1,
        isPinned: false,
        isTried: false,
        probe: { status: 'idle' },
    };
}

describe('VodSourceLineComponent', () => {
    let fixture: ComponentFixture<VodSourceLineComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [VodSourceLineComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            PORTALS: {
                MULTI_SOURCE: {
                    SOURCE: 'Source',
                    CHECK: 'Check',
                    PROBE_OK: 'Available',
                    FROM_TITLE: '{{value}}, from the title',
                    VERSIONS: '{{count}} versions',
                    ALSO_FOUND_IN_ONE: 'also found in 1 other source',
                    ALSO_FOUND_IN_OTHER:
                        'also found in {{count}} other sources',
                },
            },
        });
        translate.use('en');
        fixture = TestBed.createComponent(VodSourceLineComponent);
    });

    function render(sources: VodSourceDescriptor[]): string {
        fixture.componentRef.setInput('source', sources[0]);
        fixture.componentRef.setInput('sources', sources);
        fixture.detectChanges();
        return (fixture.nativeElement as HTMLElement).textContent
            ?.replace(/\s+/g, ' ')
            .trim() as string;
    }

    const link = () =>
        (fixture.nativeElement as HTMLElement).querySelector('button');

    it('holds everything about a single copy, its check included', () => {
        const checked = vi.fn();
        fixture.componentInstance.checkRequested.subscribe(checked);
        const only = copy('Harbor', 1);

        expect(render([only])).toBe(
            'SourceHarbor·4K, English, from the title Check'
        );
        link()?.click();
        expect(checked).toHaveBeenCalledWith(only.id);

        const answered = {
            ...only,
            probe: { status: 'ok' as const, latencyMs: 300 },
        };
        // A verdict kept from an earlier visit comes without the facts.
        expect(render([answered])).toContain('Available');
        expect(link()).not.toBeNull();

        const container = { value: 'mkv', provenance: 'api' as const };
        expect(render([{ ...answered, container }])).toContain('Available');
        expect(link()).toBeNull();
    });

    it('leads to the list and counts other playlists, not copies', () => {
        const opened = vi.fn();
        fixture.componentInstance.listRequested.subscribe(opened);

        expect(render([copy('Harbor', 1), copy('Harbor', 2)])).toContain(
            '2 versions'
        );
        expect(
            render([copy('Harbor', 1), copy('Birch', 2), copy('Birch', 3)])
        ).toContain('also found in 1 other source');
        expect(
            render([copy('Harbor', 1), copy('Birch', 2), copy('Pier', 3)])
        ).toContain('also found in 2 other sources');

        link()?.click();
        expect(opened).toHaveBeenCalled();
    });
});

import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import type { TitleInSource } from '@iptvnator/portal/shared/data-access';
import { TitleOtherSourcesComponent } from './title-other-sources.component';

function source(
    playlistName: string,
    status: TitleInSource['status']
): TitleInSource {
    return {
        match: {
            queryTitle: 'Night Ferry',
            playlistId: playlistName,
            playlistName,
            categoryId: 1,
            xtreamId: 10,
            type: 'movie',
            trailingYear: null,
        },
        status,
    };
}

describe('TitleOtherSourcesComponent', () => {
    let fixture: ComponentFixture<TitleOtherSourcesComponent>;

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [TitleOtherSourcesComponent, TranslateModule.forRoot()],
        });
        fixture = TestBed.createComponent(TitleOtherSourcesComponent);
        fixture.componentRef.setInput('title', 'Night Ferry');
    });

    const states = () =>
        [
            ...(fixture.nativeElement as HTMLElement).querySelectorAll(
                '.other-sources__status'
            ),
        ].map((state) => state.textContent?.trim().split('.').at(-1));

    it('renders nothing without another source', () => {
        fixture.componentRef.setInput('sources', []);
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent.trim()).toBe('');
    });

    it('names each source with its state and opens the chosen one', () => {
        const sources = [
            source('Nova TV', { reachability: 'ok' }),
            source('Harbor Stream', { reachability: 'unknown' }),
            source('Pier One', { reachability: 'unknown', pending: true }),
            source('Old Dock', { reachability: 'bad', reason: 'timeout' }),
        ];
        fixture.componentRef.setInput('sources', sources);
        const selected = jest.fn();
        fixture.componentInstance.selected.subscribe(selected);
        fixture.detectChanges();

        expect(states()).toEqual([
            'available',
            'unknown',
            'checking',
            'timeout',
        ]);
        fixture.nativeElement.querySelectorAll('button')[1].click();
        expect(selected).toHaveBeenCalledWith(sources[1].match);
    });
});

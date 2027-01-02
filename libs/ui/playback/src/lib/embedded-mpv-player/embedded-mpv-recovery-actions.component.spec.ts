import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { EmbeddedMpvRecoveryActionsComponent } from './embedded-mpv-recovery-actions.component';

describe('EmbeddedMpvRecoveryActionsComponent', () => {
    const setup = (exhausted?: boolean) => {
        TestBed.configureTestingModule({
            imports: [
                EmbeddedMpvRecoveryActionsComponent,
                TranslateModule.forRoot(),
            ],
        });
        const fixture = TestBed.createComponent(
            EmbeddedMpvRecoveryActionsComponent
        );
        fixture.componentRef.setInput('retryEnabled', true);
        fixture.componentRef.setInput('showSources', false);
        fixture.componentRef.setInput(
            'searchOffer',
            exhausted === undefined ? null : { total: 2, exhausted }
        );
        fixture.detectChanges();
        const find = (): HTMLButtonElement | null =>
            fixture.nativeElement.querySelector(
                '[data-test-id="playback-find-source"]'
            );
        return { fixture, find };
    };

    it('offers a search for a working source only when the page has one', () => {
        expect(setup().find()).toBeNull();
    });

    it('asks for the search and names a repeat after a fruitless one', () => {
        const { fixture, find } = setup(false);
        const asked = vi.fn();
        fixture.componentInstance.searchRequested.subscribe(asked);
        expect(find()?.textContent).toContain(
            'PORTALS.LIVE_BACKUP.FIND_WORKING'
        );
        find()?.click();
        expect(asked).toHaveBeenCalledTimes(1);

        fixture.componentRef.setInput('searchOffer', {
            total: 2,
            exhausted: true,
        });
        fixture.detectChanges();
        expect(find()?.textContent).toContain(
            'PORTALS.LIVE_BACKUP.SEARCH_AGAIN'
        );
    });
});

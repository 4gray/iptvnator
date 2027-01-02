import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { WhatsNewAudienceService } from './whats-new-audience.service';
import { WhatsNewCardComponent } from './whats-new-card.component';
import { WHATS_NEW_RELEASES } from './whats-new.content';
import { WhatsNewSectionComponent } from './whats-new-section.component';

const release = WHATS_NEW_RELEASES.find((r) => r.version === '0.27')!;
const audience = signal({ desktop: true, hasXtream: true });
const dialog = { open: vi.fn() };
const originalElectron = window.electron;

describe("What's new components", () => {
    beforeEach(() => {
        dialog.open.mockReset();
        audience.set({ desktop: true, hasXtream: true });
        window.electron = {
            getAppUpdateReleaseNotes: vi.fn(),
        } as unknown as typeof window.electron;
        TestBed.configureTestingModule({
            imports: [
                WhatsNewCardComponent,
                WhatsNewSectionComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: MatDialog, useValue: dialog },
                { provide: WhatsNewAudienceService, useValue: { audience } },
            ],
        });
    });

    afterEach(() => {
        window.electron = originalElectron;
    });

    const query = (fixture: ComponentFixture<unknown>, id: string) =>
        (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
            `[data-test-id="${id}"]`
        )!;

    describe('card', () => {
        let fixture: ComponentFixture<WhatsNewCardComponent>;
        const closed = vi.fn();
        const click = (id: string) => {
            query(fixture, id).click();
            fixture.detectChanges();
        };

        beforeEach(() => {
            closed.mockReset();
            fixture = TestBed.createComponent(WhatsNewCardComponent);
            fixture.componentRef.setInput('version', '0.27');
            fixture.componentRef.setInput('cards', release.cards.slice(0, 2));
            fixture.componentInstance.closed.subscribe(closed);
            fixture.detectChanges();
        });

        it('steps through the novelties and closes after the last', () => {
            const title = () => query(fixture, 'whats-new-title').textContent;
            expect(title()).toContain(release.cards[0].titleKey);

            click('whats-new-next');
            expect(title()).toContain(release.cards[1].titleKey);
            expect(closed).not.toHaveBeenCalled();
            expect(query(fixture, 'whats-new-next').textContent).toContain(
                'WHATS_NEW.DONE'
            );

            click('whats-new-next');
            expect(closed).toHaveBeenCalledTimes(1);
        });

        it('opens the release notes of the version and closes', () => {
            click('whats-new-all');

            expect(dialog.open.mock.calls[0][1].data).toMatchObject({
                initialVersion: '0.27.0',
            });
            expect(closed).toHaveBeenCalledTimes(1);
        });

        it('opens the page on GitHub where the app cannot load the notes', () => {
            window.electron = undefined as unknown as typeof window.electron;
            const open = vi.spyOn(window, 'open').mockReturnValue(null);

            click('whats-new-all');

            expect(open).toHaveBeenCalledWith(
                'https://github.com/4gray/iptvnator/releases/tag/v0.27.0',
                '_blank',
                'noreferrer'
            );
            open.mockRestore();
        });
    });

    describe('section', () => {
        const render = (version: string) => {
            const fixture = TestBed.createComponent(WhatsNewSectionComponent);
            fixture.componentRef.setInput('version', version);
            fixture.detectChanges();
            return fixture.nativeElement as HTMLElement;
        };

        it('shows three cards and names the rest in the list', () => {
            const element = render('0.27.1');

            expect(
                element.querySelectorAll(
                    '[data-test-id="whats-new-section-card"]'
                )
            ).toHaveLength(3);
            expect(element.querySelector('.more')?.textContent).toContain(
                'WHATS_NEW.V0_27.THEMES_TITLE'
            );
        });

        it('opens the release notes of the version on show', () => {
            render('0.27.1')
                .querySelector<HTMLElement>(
                    '[data-test-id="whats-new-section-notes"]'
                )
                ?.click();

            expect(dialog.open.mock.calls[0][1].data).toMatchObject({
                initialVersion: '0.27.0',
            });
        });

        it('does not mention features this app lacks', () => {
            audience.set({ desktop: false, hasXtream: true });

            expect(render('0.27.0').textContent).not.toContain('COPIES_TITLE');
        });
    });
});

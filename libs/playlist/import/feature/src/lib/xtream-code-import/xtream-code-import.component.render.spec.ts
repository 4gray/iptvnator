import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { XtreamConnectionTestService } from '@iptvnator/services/xtream-connection-test';
import { XtreamCodeImportComponent } from './xtream-code-import.component';

/**
 * The connection-test result renders under the server URL, but Test sits in
 * the dialog footer. On a short window (a TV, or with the on-screen keyboard
 * up) the user is scrolled to the footer when the answer arrives, so the
 * result has to bring itself into view.
 */
describe('XtreamCodeImportComponent connection-test result', () => {
    let fixture: ComponentFixture<XtreamCodeImportComponent>;
    let test: jest.Mock;
    let scrollIntoView: jest.Mock;
    const original = HTMLElement.prototype.scrollIntoView;

    beforeEach(async () => {
        scrollIntoView = jest.fn();
        HTMLElement.prototype.scrollIntoView = scrollIntoView;
        test = jest.fn().mockResolvedValue({
            status: 'active',
            serverUrl: 'https://portal.example.com',
            usedHttpFallback: false,
        });
        await TestBed.configureTestingModule({
            imports: [
                XtreamCodeImportComponent,
                TranslateModule.forRoot(),
                NoopAnimationsModule,
            ],
            providers: [
                { provide: Store, useValue: { dispatch: jest.fn() } },
                { provide: XtreamConnectionTestService, useValue: { test } },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: false },
                },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(XtreamCodeImportComponent);
        fixture.autoDetectChanges();
        await settle();
    });

    afterEach(() => {
        HTMLElement.prototype.scrollIntoView = original;
    });

    async function settle(): Promise<void> {
        await fixture.whenStable();
        await new Promise((resolve) => setTimeout(resolve));
    }

    const status = () =>
        (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
            'p[role="status"]'
        );

    it('scrolls the result into view when the test answers', async () => {
        fixture.componentInstance.form.patchValue({
            title: 'Portal',
            serverUrl: 'https://portal.example.com',
            username: 'user',
            password: 'pass',
        });
        await settle();
        expect(scrollIntoView).not.toHaveBeenCalled();

        await fixture.componentInstance.testConnection(true);
        await settle();

        expect(status()?.textContent).toContain(
            'HOME.XTREAM_PLAYLIST.CONNECTION_TEST.ACTIVE'
        );
        expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
        expect(scrollIntoView.mock.contexts.at(-1)).toBe(status());
    });

    it('still shows the result on an engine without scrollIntoView', async () => {
        HTMLElement.prototype.scrollIntoView =
            undefined as unknown as typeof original;
        fixture.componentInstance.form.patchValue({
            title: 'Portal',
            serverUrl: 'https://portal.example.com',
            username: 'user',
            password: 'pass',
        });
        await settle();

        await fixture.componentInstance.testConnection(true);
        await settle();

        expect(status()?.textContent).toContain(
            'HOME.XTREAM_PLAYLIST.CONNECTION_TEST.ACTIVE'
        );
    });

    it('does not scroll while the test is still running', async () => {
        test.mockReturnValue(new Promise(() => undefined));
        fixture.componentInstance.form.patchValue({
            title: 'Portal',
            serverUrl: 'https://portal.example.com',
            username: 'user',
            password: 'pass',
        });
        await settle();

        void fixture.componentInstance.testConnection(true);
        await settle();

        expect(status()?.textContent).toContain(
            'HOME.XTREAM_PLAYLIST.CONNECTION_TEST.TESTING'
        );
        expect(scrollIntoView).not.toHaveBeenCalled();
    });
});

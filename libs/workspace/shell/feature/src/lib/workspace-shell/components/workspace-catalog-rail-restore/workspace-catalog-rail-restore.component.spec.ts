import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { CatalogCategoriesFoldService } from '@iptvnator/portal/shared/util';
import { WorkspaceShellHeaderService } from '../../services/workspace-shell-header.service';
import { WorkspaceCatalogRailRestoreComponent } from './workspace-catalog-rail-restore.component';

describe('WorkspaceCatalogRailRestoreComponent', () => {
    const showCatalogRailRestore = signal(false);
    const showCatalogRail = jest.fn();

    beforeEach(() => {
        showCatalogRailRestore.set(false);
        showCatalogRail.mockClear();
        TestBed.configureTestingModule({
            imports: [
                WorkspaceCatalogRailRestoreComponent,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: WorkspaceShellHeaderService,
                    useValue: { showCatalogRailRestore, showCatalogRail },
                },
            ],
        });
    });

    it('lets the rail be hidden while it is there, and brings it back', async () => {
        const fold = TestBed.inject(CatalogCategoriesFoldService);
        expect(fold.canBeHidden()).toBe(false);

        const fixture = TestBed.createComponent(
            WorkspaceCatalogRailRestoreComponent
        );
        // Focus needs an element that is in the document.
        document.body.appendChild(fixture.nativeElement);
        fixture.detectChanges();
        expect(fold.canBeHidden()).toBe(true);
        const handle = (): HTMLButtonElement | null =>
            fixture.nativeElement.querySelector(
                '[data-test-id="catalog-rail-restore"]'
            );
        expect(handle()).toBeNull();

        // The rail folded under a title's details: the handle takes the
        // focus its chevron lost.
        showCatalogRailRestore.set(true);
        fixture.detectChanges();
        await new Promise((resolve) => setTimeout(resolve));
        expect(handle()?.getAttribute('aria-label')).toBe(
            'LAYOUT.SHOW_CATEGORIES'
        );
        expect(document.activeElement).toBe(handle());
        handle()?.click();
        expect(showCatalogRail).toHaveBeenCalled();

        fixture.destroy();
        expect(fold.canBeHidden()).toBe(false);
    });
});

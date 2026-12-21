import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { CategoryRailHeaderComponent } from './category-rail-header.component';

describe('CategoryRailHeaderComponent', () => {
    let fixture: ComponentFixture<CategoryRailHeaderComponent>;
    let header: CategoryRailHeaderComponent;

    const query = <T extends HTMLElement>(selector: string) =>
        fixture.nativeElement.querySelector(selector) as T | null;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                CategoryRailHeaderComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(CategoryRailHeaderComponent);
        header = fixture.componentInstance;
        fixture.componentRef.setInput('heading', 'CHANNELS.GROUPS');
        fixture.detectChanges();
    });

    it('opens the search field and clears its term when it closes', () => {
        query<HTMLButtonElement>(
            '[data-test-id="category-rail-search"]'
        )?.click();
        fixture.detectChanges();
        expect(header.searchOpen()).toBe(true);
        expect(query('.rail-divider')).toBeNull();

        const input = query<HTMLInputElement>('.rail-search input');
        input!.value = 'news';
        input!.dispatchEvent(new Event('input'));
        expect(header.searchTerm()).toBe('news');

        query<HTMLButtonElement>(
            '[data-test-id="category-rail-search"]'
        )?.click();
        fixture.detectChanges();
        expect(header.searchOpen()).toBe(false);
        expect(header.searchTerm()).toBe('');
        expect(query('.rail-divider')).not.toBeNull();
    });

    it('clears a typed term first, then closes the field', () => {
        header.searchOpen.set(true);
        header.searchTerm.set('news');
        fixture.detectChanges();

        query<HTMLButtonElement>('.rail-search__clear')?.click();
        expect(header.searchTerm()).toBe('');
        expect(header.searchOpen()).toBe(true);

        query<HTMLButtonElement>('.rail-search__clear')?.click();
        expect(header.searchOpen()).toBe(false);
    });

    it('closes only the search on Escape and returns focus to its toggle', async () => {
        header.searchOpen.set(true);
        header.searchTerm.set('news');
        fixture.detectChanges();
        const outer = jest.fn();
        fixture.nativeElement.addEventListener('keydown', outer);

        query('.rail-search input')?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
        fixture.detectChanges();
        await Promise.resolve();

        expect(header.searchOpen()).toBe(false);
        expect(header.searchTerm()).toBe('');
        expect(outer).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(
            query('[data-test-id="category-rail-search"]')
        );
    });

    it('shows the current sort mode and emits a picked one', () => {
        fixture.componentRef.setInput('serverSortIcon', 'drag_indicator');
        fixture.detectChanges();
        const sort = () =>
            query<HTMLButtonElement>('[data-test-id="category-rail-sort"]')!;
        expect(sort().textContent?.trim()).toBe('drag_indicator');
        expect(sort().classList).not.toContain('rail-header__action--active');

        fixture.componentRef.setInput('sortMode', 'name-desc');
        fixture.detectChanges();
        expect(sort().textContent?.trim()).toBe('arrow_downward');
        expect(sort().classList).toContain('rail-header__action--active');

        const picked: string[] = [];
        header.sortModeChange.subscribe((mode) => picked.push(mode));
        sort().click();
        fixture.detectChanges();
        (
            document.querySelectorAll(
                '.mat-mdc-menu-panel button'
            )[1] as HTMLButtonElement
        ).click();
        expect(picked).toEqual(['name-asc']);
    });

    it('emits manage and hide from their actions', () => {
        fixture.componentRef.setInput('showManage', true);
        fixture.componentRef.setInput('manageTestId', 'm3u-manage-groups');
        fixture.componentRef.setInput('showHide', true);
        fixture.detectChanges();
        const manage = jest.fn();
        const hide = jest.fn();
        header.manageRequested.subscribe(manage);
        header.hideRequested.subscribe(hide);

        query<HTMLButtonElement>('[data-test-id="m3u-manage-groups"]')?.click();
        query<HTMLButtonElement>(
            '[data-test-id="category-rail-hide"]'
        )?.click();

        expect(manage).toHaveBeenCalledTimes(1);
        expect(hide).toHaveBeenCalledTimes(1);
    });

    it('names the fold chevron, else the first enabled action, as focus target', () => {
        fixture.componentRef.setInput('showHide', true);
        fixture.detectChanges();
        expect(header.focusTarget()).toBe(
            query('[data-test-id="category-rail-hide"]')
        );

        fixture.componentRef.setInput('showHide', false);
        fixture.detectChanges();
        expect(header.focusTarget()).toBe(
            query('[data-test-id="category-rail-search"]')
        );

        fixture.componentRef.setInput('actionsDisabled', true);
        fixture.detectChanges();
        expect(header.focusTarget()).toBeNull();
    });
});

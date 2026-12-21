import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { AccountInfoDialogComponent } from './account-info-dialog.component';
import type { AccountInfoPanel } from './account-info-dialog.types';

describe('AccountInfoDialogComponent', () => {
    let fixture: ComponentFixture<AccountInfoDialogComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                AccountInfoDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(AccountInfoDialogComponent);
        fixture.componentRef.setInput('headingKey', 'ACCOUNT.TITLE');
        fixture.componentRef.setInput('loadState', 'ready');
    });

    function render(inputs: Record<string, unknown>): HTMLElement {
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    function texts(root: HTMLElement, selector: string): string[] {
        return [...root.querySelectorAll(selector)].map(
            (element) => element.textContent?.trim() ?? ''
        );
    }

    it('renders pills with their modifiers and eyebrow segments with dividers', () => {
        const root = render({
            pills: [
                { text: 'Active', modifier: 'active' },
                { text: 'TRIAL', translate: true, modifier: 'trial' },
                { text: 'CACHED', translate: true, modifier: 'cached' },
            ],
            eyebrow: [{ text: 'http' }, { text: 'Europe/Berlin' }],
        });

        const pills = root.querySelectorAll('.account-dialog__status-pill');
        expect(pills).toHaveLength(3);
        expect(
            pills[0].classList.contains('account-dialog__status-pill--active')
        ).toBe(true);
        expect(
            pills[1].classList.contains('account-dialog__status-pill--trial')
        ).toBe(true);
        expect(
            pills[2].classList.contains('account-dialog__status-pill--cached')
        ).toBe(true);
        expect(texts(root, '.account-dialog__status-pill')).toEqual([
            'Active',
            'TRIAL',
            'CACHED',
        ]);
        expect(
            root.querySelectorAll('.account-dialog__eyebrow-divider')
        ).toHaveLength(1);
        expect(
            root.querySelector('.account-dialog__eyebrow')?.textContent
        ).toContain('Europe/Berlin');
    });

    it('shows the hero message with an inline retry that emits', () => {
        const retry = jest.fn();
        fixture.componentInstance.retry.subscribe(retry);
        const root = render({
            message: { text: 'PAUSED', translate: true, retry: true },
        });

        expect(
            root.querySelector('.account-dialog__message')?.textContent
        ).toContain('PAUSED');
        root.querySelector<HTMLButtonElement>(
            '.account-dialog__message button'
        )?.click();
        expect(retry).toHaveBeenCalledTimes(1);
    });

    it('renders stat cards with a meter only where one is given', () => {
        const root = render({
            stats: [
                { icon: 'bolt', labelKey: 'A', value: '1/2', meter: 50 },
                { icon: 'tv', labelKey: 'B', value: '3', meter: null },
                { icon: 'timer', labelKey: 'C', value: '2', warning: true },
            ],
            statColumns: 3,
        });

        expect(texts(root, '.account-stat__value')).toEqual(['1/2', '3', '2']);
        expect(root.querySelectorAll('.account-stat__meter')).toHaveLength(1);
        expect(
            root.querySelectorAll('.account-stat__value--warning')
        ).toHaveLength(1);
        expect(
            root
                .querySelector('.account-dialog__hero-stats')
                ?.classList.contains('account-dialog__hero-stats--three')
        ).toBe(true);
    });

    it('sizes the loading skeleton from the column and row inputs', () => {
        const root = render({
            loadState: 'loading',
            statColumns: 3,
            skeletonRows: 2,
        });

        expect(root.querySelectorAll('.account-skeleton--stat')).toHaveLength(
            3
        );
        // Two panels, each with two full rows and one short row.
        expect(root.querySelectorAll('.account-skeleton--row')).toHaveLength(6);
        expect(
            root.querySelector('.account-dialog__loading-copy')
        ).not.toBeNull();
    });

    it('switches the error copy to the paused variant and retries', () => {
        const retry = jest.fn();
        fixture.componentInstance.retry.subscribe(retry);
        const root = render({ loadState: 'error', requestsPaused: true });

        expect(
            root.querySelector('.account-dialog__error-state h3')?.textContent
        ).toContain('PORTALS.REQUESTS_PAUSED.TITLE');
        root.querySelector<HTMLButtonElement>(
            '.account-dialog__error-state button'
        )?.click();
        expect(retry).toHaveBeenCalledTimes(1);
    });

    it('renders rows, the empty state and chip groups of each panel', () => {
        const panels: AccountInfoPanel[] = [
            {
                titleKey: 'ACCOUNT',
                rows: [],
                empty: { titleKey: 'NO_DATA', descriptionKey: 'NO_DATA_DESC' },
            },
            {
                titleKey: 'SERVER',
                descriptionKey: 'SERVER_DESC',
                rows: [
                    { labelKey: 'URL', value: 'portal.test', mono: true },
                    {
                        labelKey: 'STATUS',
                        value: 'ACTIVE',
                        tone: 'positive',
                        translateValue: true,
                    },
                    { labelKey: 'CONN', value: '1/2', tone: 'accent' },
                ],
                chips: {
                    labelKey: 'PORTS',
                    mono: true,
                    items: [{ labelKey: 'HTTP', value: '80' }],
                },
            },
            {
                titleKey: 'FORMATS',
                rows: [{ labelKey: 'X', value: 'y', tone: 'warning' }],
                chips: { labelKey: 'ALLOWED', items: [] },
            },
        ];
        const root = render({ panels });

        expect(
            root.querySelector('.account-dialog__empty-copy h4')?.textContent
        ).toContain('NO_DATA');
        expect(texts(root, '.account-panel__description')).toEqual([
            'SERVER_DESC',
        ]);
        expect(
            root.querySelectorAll('.account-detail-row__value--mono')
        ).toHaveLength(1);
        expect(
            root.querySelectorAll('.account-detail-row__value--positive')
        ).toHaveLength(1);
        expect(
            root.querySelectorAll('.account-detail-row__value--accent')
        ).toHaveLength(1);
        expect(
            root.querySelectorAll('.account-detail-row__value--warning')
        ).toHaveLength(1);
        expect(texts(root, '.account-chip--mono')).toEqual(['HTTP 80']);
        expect(texts(root, '.account-chip--muted')).toEqual(['-']);
    });
});

import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { StorageUsage } from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsStorageSectionComponent } from './settings-storage-section.component';
import { SettingsStorageFacade } from './settings-storage.facade';
import { buildStorageView, type StorageView } from './settings-storage.utils';

const MB = 1024 * 1024;

const USAGE: StorageUsage = {
    measuredAt: 1,
    databaseBytes: 0,
    dataDirectory: '/synthetic/data',
    freeDiskBytes: 900 * MB,
    parts: [
        {
            kind: 'xtream',
            bytes: 300 * MB,
            estimated: true,
            items: [
                {
                    id: 'synthetic-a',
                    label: 'Synthetic Account A',
                    bytes: 300 * MB,
                    count: 61204,
                },
            ],
        },
        { kind: 'tmdb', bytes: 20 * MB, estimated: false, items: [] },
        { kind: 'personal', bytes: 1 * MB, estimated: false, items: [] },
        { kind: 'image-cache', bytes: 1024, estimated: false, items: [] },
        { kind: 'db-free', bytes: 64 * MB, estimated: false, items: [] },
    ],
};

describe('SettingsStorageSectionComponent', () => {
    let fixture: ComponentFixture<SettingsStorageSectionComponent>;
    let facade: {
        state: ReturnType<typeof signal<string>>;
        busy: ReturnType<typeof signal<string | null>>;
        view: ReturnType<typeof signal<StorageView | null>>;
        dataDirectory: ReturnType<typeof signal<string>>;
        freeDiskBytes: ReturnType<typeof signal<number | null>>;
        load: jest.Mock;
        revealDataDirectory: jest.Mock;
        runAction: jest.Mock;
        runReclaim: jest.Mock;
        watched: ReturnType<typeof signal<{ ids: number[]; bytes: number }>>;
        canClearItem: jest.Mock;
        clearItem: jest.Mock;
        isItemLocked: jest.Mock;
    };

    const host = () => fixture.nativeElement as HTMLElement;
    const partRow = (kind: string) =>
        host().querySelector<HTMLElement>(`.storage-part[data-part="${kind}"]`);
    const actionOf = (kind: string) =>
        partRow(kind)?.querySelector<HTMLButtonElement>(
            '.storage-part__action'
        );

    beforeEach(async () => {
        facade = {
            state: signal('ready'),
            busy: signal<string | null>(null),
            view: signal<StorageView | null>(
                buildStorageView(USAGE, {
                    kind: 'downloads',
                    bytes: 0,
                    estimated: false,
                    items: [],
                })
            ),
            dataDirectory: signal(USAGE.dataDirectory),
            freeDiskBytes: signal<number | null>(USAGE.freeDiskBytes),
            load: jest.fn().mockResolvedValue(undefined),
            revealDataDirectory: jest.fn(),
            runAction: jest.fn(),
            runReclaim: jest.fn(),
            watched: signal({ ids: [] as number[], bytes: 0 }),
            canClearItem: jest.fn(
                (row: { kind: string }) => row.kind === 'xtream'
            ),
            clearItem: jest.fn(),
            isItemLocked: jest.fn().mockReturnValue(false),
        };
        await TestBed.configureTestingModule({
            imports: [
                SettingsStorageSectionComponent,
                TranslateModule.forRoot(),
            ],
        })
            .overrideComponent(SettingsStorageSectionComponent, {
                set: {
                    providers: [
                        { provide: SettingsStorageFacade, useValue: facade },
                    ],
                },
            })
            .compileComponents();
        fixture = TestBed.createComponent(SettingsStorageSectionComponent);
        fixture.detectChanges();
    });

    it('measures on open and shows the total, the bar and the data folder', () => {
        expect(facade.load).toHaveBeenCalledTimes(1);
        expect(host().querySelector('.storage-summary')?.textContent).toContain(
            '/synthetic/data'
        );
        expect(
            host().querySelectorAll('.storage-bar__segment').length
        ).toBeGreaterThan(2);
    });

    it('expands a part to its sources and clears one of them', () => {
        const component = fixture.componentInstance;
        expect(component.isExpanded('xtream')).toBe(false);

        partRow('xtream')
            ?.querySelector<HTMLButtonElement>('.storage-part__main')
            ?.click();
        fixture.detectChanges();

        expect(component.isExpanded('xtream')).toBe(true);
        const item = partRow('xtream')?.querySelector('.storage-item');
        expect(item?.textContent).toContain('Synthetic Account A');
        expect(item?.querySelector('.storage-item__count')).not.toBeNull();
        expect(component.formatCount(61204)).toBe((61204).toLocaleString());
        item?.querySelector<HTMLButtonElement>('button')?.click();
        expect(facade.clearItem).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'xtream' }),
            expect.objectContaining({ id: 'synthetic-a' })
        );

        component.toggle('xtream');
        expect(component.isExpanded('xtream')).toBe(false);
    });

    it('runs a part action and disables parts with nothing to free', () => {
        actionOf('tmdb')?.click();

        expect(facade.runAction).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'tmdb' })
        );
        expect(actionOf('image-cache')?.disabled).toBe(true);
        expect(actionOf('personal')).toBeFalsy();
    });

    it('locks every action while a clean-up runs and marks the busy row', () => {
        const component = fixture.componentInstance;
        const rows = facade.view()?.rows ?? [];
        const find = (kind: string) => {
            const row = rows.find((candidate) => candidate.kind === kind);
            if (!row) throw new Error(`missing row ${kind}`);
            return row;
        };

        facade.busy.set('compact');
        fixture.detectChanges();

        expect(actionOf('tmdb')?.disabled).toBe(true);
        expect(component.isActionDisabled(find('tmdb'))).toBe(true);
        expect(component.isRowBusy(find('db-free'))).toBe(true);
        expect(component.isRowBusy(find('tmdb'))).toBe(false);

        facade.busy.set('tmdb');
        expect(component.isRowBusy(find('tmdb'))).toBe(true);
    });

    it('shows the measuring and error states instead of the parts', () => {
        facade.view.set(null);
        facade.state.set('loading');
        fixture.detectChanges();
        expect(host().querySelector('.storage-measuring')).not.toBeNull();
        expect(host().querySelector('.storage-parts')).toBeNull();

        facade.state.set('error');
        fixture.detectChanges();
        expect(host().querySelector('app-state-view')).not.toBeNull();
    });

    it('offers the rebuildable parts as one-click shortcuts', () => {
        const reclaim = host().querySelector(
            '[data-test-id="storage-reclaim"]'
        );
        const chips = Array.from(
            host().querySelectorAll<HTMLButtonElement>('.storage-reclaim__chip')
        );

        expect(reclaim?.textContent).toContain('SETTINGS.STORAGE.CAN_FREE');
        // The 1 KB browser cache is not worth a shortcut.
        expect(chips.map((chip) => chip.dataset['part'])).toEqual([
            'db-free',
            'tmdb',
        ]);
        expect(chips[0].textContent).toContain('64 MB');

        chips[1].click();
        expect(facade.runReclaim).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'tmdb',
                row: expect.objectContaining({ action: 'clear-tmdb' }),
            })
        );
    });

    it('locks the shortcuts and spins the running one while a clean-up runs', () => {
        facade.busy.set('compact');
        fixture.detectChanges();

        const chips = Array.from(
            host().querySelectorAll<HTMLButtonElement>('.storage-reclaim__chip')
        );
        expect(chips.every((chip) => chip.disabled)).toBe(true);
        expect(chips[0].querySelector('mat-spinner')).not.toBeNull();
        expect(chips[1].querySelector('mat-spinner')).toBeNull();
    });

    it('offers watched downloads first when they are the largest', () => {
        facade.watched.set({ ids: [1, 2], bytes: 900 * MB });
        fixture.detectChanges();

        const first = host().querySelector<HTMLButtonElement>(
            '.storage-reclaim__chip'
        );
        expect(first?.dataset['part']).toBe('downloads');
        expect(first?.textContent).toContain('900 MB');
        facade.busy.set('watched-downloads');
        fixture.detectChanges();
        expect(first?.querySelector('mat-spinner')).not.toBeNull();
    });
});

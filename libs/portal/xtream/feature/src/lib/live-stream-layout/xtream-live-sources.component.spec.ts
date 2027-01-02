import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import type { LiveChannelCopy } from '@iptvnator/shared/interfaces';
import { XtreamLiveBackup } from './xtream-live-backup';
import { XtreamLiveSourcesComponent } from './xtream-live-sources.component';

const copy: LiveChannelCopy = {
    playlistId: 'north',
    playlistName: 'Northline',
    xtreamId: 30,
    title: 'Fieldside Sports HD',
    match: 'similar',
    quality: 'HD',
    sameServer: true,
};

describe('XtreamLiveSourcesComponent', () => {
    let fixture: ComponentFixture<XtreamLiveSourcesComponent>;
    const copies = signal<LiveChannelCopy[]>([copy]);
    const progress = signal<{ index: number; total: number } | null>(null);
    const backup = {
        copies,
        ownName: signal('Harbor TV'),
        activeCopy: signal(null),
        activeKey: signal(''),
        pendingKey: signal(''),
        searchProgress: progress,
        autoSwitch: signal(true),
        choose: jest.fn().mockResolvedValue(undefined),
        findWorking: jest.fn(),
        setAutoSwitch: jest.fn(),
    };
    const byId = (id: string) =>
        document.querySelector<HTMLElement>(`[data-test-id="${id}"]`);

    beforeEach(() => {
        jest.clearAllMocks();
        copies.set([copy]);
        progress.set(null);
        TestBed.configureTestingModule({
            imports: [XtreamLiveSourcesComponent, TranslateModule.forRoot()],
            providers: [{ provide: XtreamLiveBackup, useValue: backup }],
        });
        fixture = TestBed.createComponent(XtreamLiveSourcesComponent);
        fixture.detectChanges();
    });

    const open = () => {
        byId('live-sources-chip')?.click();
        fixture.detectChanges();
    };

    it('shows nothing for a channel without copies', () => {
        copies.set([]);
        fixture.detectChanges();
        expect(byId('live-sources-chip')).toBeNull();
    });

    it('lists the sources and plays the chosen one', () => {
        open();
        expect(byId('live-sources-panel')?.textContent).toContain('Northline');

        byId('live-source-copy')?.click();
        fixture.detectChanges();
        expect(backup.choose).toHaveBeenCalledWith(copy);
        expect(byId('live-sources-panel')).toBeNull();

        open();
        byId('live-source-main')?.click();
        expect(backup.choose).toHaveBeenLastCalledWith(null);
    });

    it('starts the search from the panel and closes on Escape', () => {
        open();
        byId('live-sources-find')?.click();
        fixture.detectChanges();
        expect(backup.findWorking).toHaveBeenCalledTimes(1);
        expect(byId('live-sources-panel')).toBeNull();

        open();
        fixture.componentInstance.onKeydown(
            new KeyboardEvent('keydown', { key: 'Escape' })
        );
        fixture.detectChanges();
        expect(byId('live-sources-panel')).toBeNull();
    });

    it('names the search on the button while it runs', () => {
        progress.set({ index: 2, total: 5 });
        fixture.detectChanges();
        expect(byId('live-sources-chip')?.textContent).toContain(
            'PORTALS.LIVE_BACKUP.SEARCHING'
        );
    });
});

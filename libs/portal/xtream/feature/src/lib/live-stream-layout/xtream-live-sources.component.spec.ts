import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { NotificationService } from '@iptvnator/services';
import type {
    LiveChannelCopy,
    StreamPassport,
} from '@iptvnator/shared/interfaces';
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
        priority: signal('stable'),
        setPriority: jest.fn(),
        landedOn: signal<{
            copy: LiveChannelCopy;
            before: LiveChannelCopy | null;
        } | null>(null),
        ownChannel: signal({ playlistId: 'harbor', xtreamId: 1 }),
        passportOf: (item: { playlistId: string } | null) =>
            item ? passports()[item.playlistId] : undefined,
    };
    const passports = signal<Record<string, StreamPassport>>({});
    const info = jest.fn();
    const passport = (
        playlistId: string,
        height: number | null,
        starts: StreamPassport['starts'] = []
    ): StreamPassport => ({
        playlistId,
        contentType: 'live',
        itemId: '1',
        facts:
            height === null
                ? null
                : {
                      width: null,
                      height,
                      fps: 50,
                      videoCodec: 'h264',
                      audioCodec: 'aac',
                      audioLanguages: ['eng'],
                      bitrateBps: null,
                  },
        starts,
    });
    const byId = (id: string) =>
        document.querySelector<HTMLElement>(`[data-test-id="${id}"]`);

    beforeEach(() => {
        jest.clearAllMocks();
        copies.set([copy]);
        progress.set(null);
        passports.set({});
        backup.landedOn.set(null);
        TestBed.configureTestingModule({
            imports: [XtreamLiveSourcesComponent, TranslateModule.forRoot()],
            providers: [
                { provide: XtreamLiveBackup, useValue: backup },
                { provide: NotificationService, useValue: { info } },
            ],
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

    it('shows what each source delivered and how its starts went', () => {
        passports.set({
            harbor: passport('harbor', 1080),
            north: passport('north', 720, [
                { at: 1, ok: true, startMs: 1840 },
                { at: 2, ok: false, startMs: null },
            ]),
        });
        fixture.detectChanges();
        open();

        const main = byId('live-source-main');
        expect(main?.textContent).toContain('1080p50');
        expect(main?.textContent).toContain('H.264 · ENG');
        const row = byId('live-source-copy');
        expect(row?.querySelector('.live-source__tag')?.textContent).toBe(
            '720p50'
        );
        expect(
            row
                ?.querySelector('.live-source__starts')
                ?.getAttribute('data-tone')
        ).toBe('fair');
        expect(row?.textContent).toContain('PORTALS.LIVE_BACKUP.START_TIME');
    });

    it('keeps the tag from the name until the picture was measured', () => {
        open();
        expect(
            byId('live-source-copy')?.querySelector('.live-source__tag')
                ?.textContent
        ).toBe('HD');
        expect(document.querySelector('.live-source__passport')).toBeNull();
    });

    it('lets the viewer choose what a search tries first', () => {
        open();
        const choices = document.querySelectorAll<HTMLElement>(
            '[data-test-id="live-sources-priority"]'
        );
        expect(choices).toHaveLength(3);
        expect(choices[0].getAttribute('aria-checked')).toBe('true');
        choices[1].click();
        expect(backup.setPriority).toHaveBeenCalledWith('picture');
    });

    it('says where a search landed and how the picture changed', () => {
        backup.landedOn.set({ copy, before: null });
        fixture.detectChanges();
        expect(info).toHaveBeenLastCalledWith('PORTALS.LIVE_BACKUP.SWITCHED', {
            source: 'Northline',
        });

        passports.set({
            harbor: passport('harbor', 1080),
            north: passport('north', 720),
        });
        backup.landedOn.set({ copy, before: null });
        fixture.detectChanges();
        expect(info).toHaveBeenLastCalledWith(
            'PORTALS.LIVE_BACKUP.SWITCHED_PICTURE',
            { source: 'Northline', now: '720p50', before: '1080p50' }
        );

        // From another copy the picture is compared with that copy's.
        passports.update((known) => ({
            ...known,
            pier: passport('pier', 480),
        }));
        backup.landedOn.set({
            copy,
            before: { ...copy, playlistId: 'pier' },
        });
        fixture.detectChanges();
        expect(info).toHaveBeenLastCalledWith(
            'PORTALS.LIVE_BACKUP.SWITCHED_PICTURE',
            { source: 'Northline', now: '720p50', before: '480p50' }
        );
    });

    it('names the search on the button while it runs', () => {
        progress.set({ index: 2, total: 5 });
        fixture.detectChanges();
        expect(byId('live-sources-chip')?.textContent).toContain(
            'PORTALS.LIVE_BACKUP.SEARCHING'
        );
    });
});

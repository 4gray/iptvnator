import { signal, type Provider } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ChannelFramesService, SettingsStore } from '@iptvnator/services';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import {
    MAT_DIALOG_DATA,
    MatDialog,
    MatDialogRef,
} from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { Channel } from '@iptvnator/shared/interfaces';
import { EpgMappingDialogComponent } from '../epg-mapping-dialog/epg-mapping-dialog.component';
import {
    ChannelDetailsDialogComponent,
    PortalChannelDetails,
} from './channel-details-dialog.component';
import {
    maskXtreamLivePassword,
    toPortalChannelDetails,
} from './portal-channel-details';

describe('ChannelDetailsDialogComponent', () => {
    let fixture: ComponentFixture<ChannelDetailsDialogComponent>;
    let component: ChannelDetailsDialogComponent;

    const channel: Channel = {
        epgParams: 'src=test-playlist',
        group: {
            title: 'News',
        },
        http: {
            origin: 'https://provider.example.com',
            referrer: 'https://provider.example.com/list',
            'user-agent': 'IPTVnator Test',
        },
        id: 'channel-1',
        name: 'News One',
        radio: 'false',
        tvg: {
            id: 'news-one',
            logo: 'https://provider.example.com/logo.png',
            name: 'News One HD',
            rec: '5',
            url: 'https://provider.example.com/guide.xml',
        },
        url: 'https://provider.example.com/stream.m3u8',
        catchup: {
            days: '5',
            source: 'https://provider.example.com/catchup.m3u8',
            type: 'append',
        },
        timeshift: '5',
    };

    const dialogRef = { close: vi.fn() };

    async function setup(
        data: Channel | PortalChannelDetails | object,
        providers: Provider[] = []
    ): Promise<void> {
        await TestBed.configureTestingModule({
            imports: [
                ChannelDetailsDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: MAT_DIALOG_DATA, useValue: data },
                { provide: MatDialogRef, useValue: dialogRef },
                ...providers,
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(ChannelDetailsDialogComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    }

    function text(): string {
        return (fixture.nativeElement as HTMLElement).textContent ?? '';
    }

    it('derives archive window and playback support from parsed catchup metadata', async () => {
        await setup(channel);

        expect(component.archiveDays).toBe(5);
        expect(component.catchupAvailable).toBe(true);
        expect(component.catchupPlaybackSupported).toBe(true);
        expect(component.archiveWindowKey).toBe(
            'CHANNELS.DETAILS_DIALOG.DAYS_OTHER'
        );
        expect(text()).toContain('CHANNELS.DETAILS_DIALOG.PLAYBACK_SUPPORTED');
        expect(text()).not.toContain('CHANNELS.DETAILS_DIALOG.CATCHUP_NONE');
    });

    it('reports playback support when the playlist gives no archive window', async () => {
        await setup({
            ...channel,
            tvg: { ...channel.tvg, rec: '' },
            catchup: {
                source: 'https://provider.example.com/catchup.m3u8',
                type: 'append',
            },
            timeshift: '',
        });

        expect(component.archiveDays).toBe(0);
        expect(component.catchupPlaybackSupported).toBe(true);
        expect(text()).toContain('CHANNELS.DETAILS_DIALOG.PLAYBACK_SUPPORTED');
        expect(text()).not.toContain('CHANNELS.DETAILS_DIALOG.DAYS_');
        expect(text()).not.toContain('CHANNELS.DETAILS_DIALOG.CATCHUP_NONE');
    });

    it('lists every field the playlist sets, each once, with a copy button on addresses and ids', async () => {
        await setup(channel);

        expect(component.rows.map((row) => row.labelKey)).toEqual([
            'CHANNELS.DETAILS_DIALOG.STREAM_URL',
            'CHANNELS.DETAILS_DIALOG.CHANNEL_ID',
            'CHANNELS.DETAILS_DIALOG.TVG_ID',
            'CHANNELS.DETAILS_DIALOG.TVG_NAME',
            'CHANNELS.DETAILS_DIALOG.TVG_LOGO',
            'CHANNELS.DETAILS_DIALOG.TVG_URL',
            'CHANNELS.DETAILS_DIALOG.EPG_PARAMS',
            'CHANNELS.DETAILS_DIALOG.TVG_REC',
            'CHANNELS.DETAILS_DIALOG.TIMESHIFT',
            'CHANNELS.DETAILS_DIALOG.CATCHUP_TYPE',
            'CHANNELS.DETAILS_DIALOG.CATCHUP_SOURCE',
            'CHANNELS.DETAILS_DIALOG.HTTP_ORIGIN',
            'CHANNELS.DETAILS_DIALOG.HTTP_REFERRER',
            'CHANNELS.DETAILS_DIALOG.HTTP_USER_AGENT',
        ]);
        expect(component.missingLabelKeys).toEqual([]);
        expect(component.subtitle).toBe('News');
        expect(
            fixture.nativeElement.querySelectorAll('.channel-details__copy')
        ).toHaveLength(component.rows.filter((row) => row.monospace).length);
        expect(
            fixture.nativeElement.querySelector('.channel-details__missing')
        ).toBeNull();
    });

    it('names the missing guide fields in one line and says that catch-up is not offered', async () => {
        await setup({
            id: 'channel-2',
            name: 'Bare Channel',
            url: 'https://provider.example.com/bare.m3u8',
            radio: 'true',
            group: { title: '' },
            tvg: { id: '', logo: '', name: '', rec: '', url: '' },
            http: { origin: '', referrer: '', 'user-agent': '' },
        } as Channel);

        expect(component.rows.map((row) => row.value)).toEqual([
            'https://provider.example.com/bare.m3u8',
            'channel-2',
        ]);
        expect(component.missingLabelKeys).toEqual([
            'CHANNELS.DETAILS_DIALOG.TVG_ID',
            'CHANNELS.DETAILS_DIALOG.TVG_NAME',
            'CHANNELS.DETAILS_DIALOG.TVG_LOGO',
            'CHANNELS.DETAILS_DIALOG.TVG_URL',
            'CHANNELS.DETAILS_DIALOG.EPG_PARAMS',
        ]);
        expect(component.subtitle).toBe('CHANNELS.DETAILS_DIALOG.RADIO');
        expect(text()).toContain('CHANNELS.DETAILS_DIALOG.CATCHUP_NONE');
        expect(text()).toContain('CHANNELS.DETAILS_DIALOG.NOT_SET');
        expect(fixture.nativeElement.querySelector('img')).toBeNull();
    });

    it('closes itself before the EPG mapping dialog opens, so the two never stack', async () => {
        await setup({
            ...channel,
            name: 'Motion Arena',
            tvg: { id: 'motion-arena', logo: '', name: '', rec: '', url: '' },
        } as Channel);
        const order: string[] = [];
        dialogRef.close.mockImplementation(() => order.push('close'));
        const open = vi
            .spyOn(fixture.debugElement.injector.get(MatDialog), 'open')
            .mockImplementation(() => {
                order.push('open');
                return {} as MatDialogRef<unknown>;
            });

        component.openEpgMapping();

        expect(order).toEqual(['close', 'open']);
        expect(open.mock.calls[0]?.[1]?.data).toEqual({
            channelKey: 'motion-arena',
            channelName: 'Motion Arena',
        });
    });

    it('leaves one dialog open after Map EPG: the mapping dialog, not the details under it', async () => {
        TestBed.configureTestingModule({
            imports: [NoopAnimationsModule, TranslateModule.forRoot()],
        });
        const dialog = TestBed.inject(MatDialog);
        const details = ChannelDetailsDialogComponent.open(dialog, {
            ...channel,
            name: 'Motion Arena',
            tvg: { id: 'motion-arena', logo: '', name: '', rec: '', url: '' },
        } as Channel);

        details.componentInstance.openEpgMapping();
        await new Promise((resolve) => setTimeout(resolve));

        expect(
            dialog.openDialogs.map((ref) => ref.componentInstance.constructor)
        ).toEqual([EpgMappingDialogComponent]);
        dialog.closeAll();
    });

    it('shows a portal channel with a masked address that still copies whole, and leaves out playlist-only parts', async () => {
        const streamUrl =
            'http://portal.example.test/live/viewer/secret-pass/17.m3u8';
        await setup(
            toPortalChannelDetails({
                id: 17,
                name: 'Motion Arena',
                category: 'Sports',
                epgId: 'motion-arena',
                streamUrl,
                shownStreamUrl: maskXtreamLivePassword(streamUrl),
                archiveDays: 3,
            })
        );

        expect(component.subtitle).toBe('Sports');
        expect(text()).not.toContain('secret-pass');
        expect(component.rows[0]).toMatchObject({
            copyValue: streamUrl,
            value: 'http://portal.example.test/live/viewer/\u2022\u2022\u2022\u2022\u2022\u2022/17.m3u8',
        });
        expect(component.archiveDays).toBe(3);
        expect(component.missingLabelKeys).toEqual([]);
        expect(component.supportsEpgMapping).toBe(false);
        expect(text()).not.toContain('CHANNELS.DETAILS_DIALOG.NOT_SET');
    });

    it('gives a portal that does not report its archive no catch-up row', async () => {
        await setup(
            toPortalChannelDetails({ id: 'provider-17', name: 'Motion Arena' })
        );

        expect(component.showCatchup).toBe(false);
        expect(text()).not.toContain('CHANNELS.DETAILS_DIALOG.CATCHUP');
        expect(component.rows.map((row) => row.labelKey)).toEqual([
            'CHANNELS.DETAILS_DIALOG.CHANNEL_ID',
        ]);
    });

    it('shows the kept frame of the channel while the lab is on', async () => {
        const frameFor = vi.fn().mockReturnValue({
            url: 'blob:frame',
            capturedAt: Date.now(),
        });
        await setup({ channel, playlistId: 'pl-1' }, [
            { provide: ChannelFramesService, useValue: { frameFor } },
            {
                provide: SettingsStore,
                useValue: {
                    channelFramesLab: signal(true),
                    epgEnabled: signal(true),
                },
            },
        ]);

        const frame = (fixture.nativeElement as HTMLElement).querySelector(
            '[data-test-id="channel-details-frame"] img'
        );
        expect(frame?.getAttribute('src')).toBe('blob:frame');
        expect(frameFor).toHaveBeenCalledWith('pl-1', 'News One');
        expect(component.channel).toBe(channel);
    });
});

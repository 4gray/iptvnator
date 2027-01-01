import type { Mock } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { Channel } from '@iptvnator/shared/interfaces';
import { ChannelStreamUrlCopier } from '../channel-stream-url-copier';
import { ChannelDetailsDialogComponent } from '../channel-details-dialog/channel-details-dialog.component';
import { RecentViewComponent, RecentViewItem } from './recent-view.component';

function createChannel(id: string, name: string, url: string): Channel {
    return {
        id,
        name,
        url,
        group: { title: 'Live' },
        tvg: {
            id,
            name,
            url: '',
            logo: '',
            rec: '',
        },
        http: {
            referrer: '',
            'user-agent': '',
            origin: '',
        },
        radio: 'false',
        epgParams: '',
    };
}

describe('RecentViewComponent', () => {
    let fixture: ComponentFixture<RecentViewComponent>;
    let component: RecentViewComponent;
    let dialog: { open: Mock };

    const primaryChannel = createChannel(
        'channel-1',
        'Recent One',
        'https://example.com/recent-one.m3u8'
    );
    const recentItems: RecentViewItem[] = [
        {
            channel: primaryChannel,
            viewedAt: '2026-04-30T12:00:00.000Z',
        },
    ];

    beforeEach(async () => {
        dialog = {
            open: vi.fn(),
        };

        await TestBed.configureTestingModule({
            imports: [
                RecentViewComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: MatDialog,
                    useValue: dialog,
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(RecentViewComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('recentItems', recentItems);
        fixture.componentRef.setInput('searchTerm', '');
        fixture.componentRef.setInput('channelEpgMap', new Map<string, null>());
        fixture.componentRef.setInput(
            'channelIconMap',
            new Map<string, string>()
        );
        fixture.componentRef.setInput('progressTick', 0);
        fixture.componentRef.setInput('shouldShowEpg', false);
        fixture.detectChanges();
    });

    it('stores context-menu coordinates and opens channel details for the selected recent channel', async () => {
        const openMenuSpy = vi
            .spyOn(component.channelContextMenu(), 'open')
            .mockImplementation(() => undefined);

        component.onChannelContextMenu(primaryChannel, {
            clientX: 104,
            clientY: 156,
        } as MouseEvent);
        await Promise.resolve();

        expect(component.contextMenuChannel()).toBe(primaryChannel);
        expect(openMenuSpy).toHaveBeenCalledWith(
            expect.objectContaining({ clientX: 104, clientY: 156 })
        );

        const copyStreamUrl = vi
            .spyOn(TestBed.inject(ChannelStreamUrlCopier), 'copy')
            .mockResolvedValue(undefined);
        component.copyStreamUrl();
        expect(component.contextMenuChannel()?.url).toBeTruthy();
        expect(copyStreamUrl).toHaveBeenCalledWith(
            component.contextMenuChannel()?.url
        );

        component.openChannelDetails();

        expect(dialog.open).toHaveBeenCalledWith(
            ChannelDetailsDialogComponent,
            expect.objectContaining({
                data: primaryChannel,
                maxWidth: 'calc(100vw - 32px)',
                width: '560px',
            })
        );
    });

    it('emits the selected channel URL when removing from the context menu', async () => {
        const removed = vi.fn();
        component.removeRecent.subscribe(removed);
        vi.spyOn(component.channelContextMenu(), 'open').mockImplementation(
            () => undefined
        );

        component.onChannelContextMenu(primaryChannel, {
            clientX: 104,
            clientY: 156,
        } as MouseEvent);
        await Promise.resolve();

        component.removeContextMenuChannel();

        expect(removed).toHaveBeenCalledWith(primaryChannel.url);
    });

    it('marks hidden channels and offers to show them again', () => {
        const toggle = vi.fn();
        Object.assign(component.hiding, { isHidden: () => true, toggle });
        fixture.componentRef.setInput('playlistId', 'source-1');
        component.contextMenuChannel.set(primaryChannel);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('[data-test-id="hidden-badge"]')
        ).not.toBeNull();
        const menu = component.channelContextMenu();
        expect([menu.showHide(), menu.showUnhide()]).toEqual([false, true]);

        menu.unhide.emit();
        expect(toggle).toHaveBeenCalledWith('source-1', primaryChannel);
    });
});

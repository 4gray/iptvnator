import { EMPTY } from 'rxjs';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import type { EpgProgram } from '@iptvnator/shared/interfaces';
import { EpgProgrammeDialogService } from '@iptvnator/ui/epg';
import { ChannelContextMenuComponent } from './channel-context-menu.component';
import { offerRowMenuActions } from './channel-row-menu-actions';

describe('ChannelContextMenuComponent', () => {
    let fixture: ComponentFixture<ChannelContextMenuComponent>;

    function render(inputs: Partial<Record<string, unknown>>) {
        TestBed.configureTestingModule({
            imports: [ChannelContextMenuComponent, TranslateModule.forRoot()],
        });
        fixture = TestBed.createComponent(ChannelContextMenuComponent);
        for (const [name, value] of Object.entries(inputs)) {
            fixture.componentRef.setInput(name, value);
        }
        fixture.detectChanges();
        return fixture.componentInstance;
    }

    async function openAt(clientX: number, clientY: number) {
        fixture.componentInstance.open({ clientX, clientY });
        fixture.detectChanges();
        await Promise.resolve();
        fixture.detectChanges();
    }

    function panel(): HTMLElement | null {
        return document.querySelector(
            '.cdk-overlay-container .mat-mdc-menu-panel'
        );
    }

    /** Each row as "icon label"; Material projects the icon outside the label span. */
    function rowTexts(): string[] {
        return rows().map(
            (row) =>
                `${row.querySelector('mat-icon')?.textContent?.trim()} ${row
                    .querySelector('.mat-mdc-menu-item-text')
                    ?.textContent?.trim()}`
        );
    }

    function rows(): HTMLElement[] {
        return Array.from(
            document.querySelectorAll<HTMLElement>(
                '.cdk-overlay-container [mat-menu-item]'
            )
        );
    }

    afterEach(() => {
        fixture?.componentInstance.close();
        fixture?.detectChanges();
    });

    it('opens at the pointer with the rows in one order and Remove as a danger row after a divider', async () => {
        render({
            showMapEpg: true,
            showDetails: true,
            openInPlaylistName: 'Living room',
            showRemoveFromHistory: true,
        });

        await openAt(144, 188);

        const anchor = fixture.nativeElement.querySelector(
            '.channel-context-menu-anchor'
        ) as HTMLElement;
        expect(anchor.style.left).toBe('144px');
        expect(anchor.style.top).toBe('188px');
        expect(panel()).not.toBeNull();
        expect(rowTexts()).toEqual([
            'settings_remote CHANNELS.MAP_EPG',
            'live_tv CHANNELS.SHOW_DETAILS',
            'open_in_new PORTALS.VIEW_IN_PORTAL_TOOLTIP',
            'delete WORKSPACE.DASHBOARD.REMOVE_FROM_HISTORY',
        ]);
        expect(rows()[2].dataset['testid']).toBe('channel-open-in-playlist');
        expect(rows()[3].classList).toContain('app-menu-item--danger');
        const divider = panel()?.querySelector('mat-divider');
        expect(divider?.nextElementSibling).toBe(rows()[3]);
    });

    it('starts with the programme and the favorite toggle of the row', async () => {
        const menu = render({ showDetails: true });
        const open = vi
            .spyOn(TestBed.inject(EpgProgrammeDialogService), 'open')
            .mockReturnValue(EMPTY);
        const programme = { title: 'Current Show' } as EpgProgram;
        const toggle = vi.fn((event: MouseEvent) => event.stopPropagation());
        const event = new MouseEvent('contextmenu');
        offerRowMenuActions(event, {
            programme,
            favorite: { active: true, toggle },
        });
        const show = async () => {
            menu.open(event);
            fixture.detectChanges();
            await Promise.resolve();
            fixture.detectChanges();
        };

        await show();
        expect(rowTexts()).toEqual([
            'info CHANNELS.SHOW_PROGRAM_DETAILS',
            'favorite CHANNELS.REMOVE_FAVORITE',
            'live_tv CHANNELS.SHOW_DETAILS',
        ]);
        rows()[0].click();
        expect(open).toHaveBeenCalledWith(programme);

        await show();
        rows()[1].click();
        expect(toggle).toHaveBeenCalledTimes(1);

        // A menu opened without a row's offer has only the host's rows.
        await openAt(10, 20);
        expect(rowTexts()).toEqual(['live_tv CHANNELS.SHOW_DETAILS']);
    });

    it('renders only the rows the host asks for, without a divider before a lone Remove', async () => {
        render({ showRemoveFromHistory: true });

        await openAt(10, 20);

        expect(rowTexts()).toEqual([
            'delete WORKSPACE.DASHBOARD.REMOVE_FROM_HISTORY',
        ]);
        expect(panel()?.querySelector('mat-divider')).toBeNull();
    });

    it('offers the playlist row for a playlist saved without a name', async () => {
        render({ openInPlaylistName: '' });

        await openAt(10, 20);

        expect(rows()).toHaveLength(1);
        expect(rows()[0].dataset['testid']).toBe('channel-open-in-playlist');
    });

    it.each([
        ['add', 'ADD_TITLE'],
        ['move', 'MOVE_TITLE'],
    ])('offers the %s folder action', async (action, label) => {
        const menu = render({ favoriteFolderAction: action });
        const selected = vi.fn();
        menu.favoriteFolderRequested.subscribe(selected);

        await openAt(10, 20);

        expect(rowTexts()).toEqual([
            `drive_file_move WORKSPACE.FAVORITE_FOLDERS.${label}…`,
        ]);
        rows()[0].click();
        expect(selected).toHaveBeenCalledWith(action);
    });

    it('returns focus to the more actions button before opening the picker', async () => {
        const menu = render({ favoriteFolderAction: 'move' });
        const origin = document.createElement('button');
        fixture.nativeElement.appendChild(origin);
        origin.addEventListener('click', (event) => menu.open(event));
        const focusBeforePicker = vi.fn();
        menu.favoriteFolderRequested.subscribe(() =>
            focusBeforePicker(document.activeElement)
        );
        origin.focus();

        origin.click();
        fixture.detectChanges();
        await Promise.resolve();
        fixture.detectChanges();
        rows()[0].focus();
        rows()[0].click();

        expect(focusBeforePicker).toHaveBeenCalledWith(origin);
    });

    it('moves an open menu to the new pointer position', async () => {
        render({ showDetails: true });
        await openAt(10, 20);

        await openAt(300, 400);

        const anchor = fixture.nativeElement.querySelector(
            '.channel-context-menu-anchor'
        ) as HTMLElement;
        expect(anchor.style.left).toBe('300px');
        expect(anchor.style.top).toBe('400px');
        expect(panel()).not.toBeNull();
    });

    it('reports each row to the host', async () => {
        const menu = render({
            showMapEpg: true,
            showDetails: true,
            openInPlaylistName: 'Living room',
            showRemoveFromHistory: true,
        });
        const picked: string[] = [];
        menu.mapEpg.subscribe(() => picked.push('map-epg'));
        menu.details.subscribe(() => picked.push('details'));
        menu.openInPlaylist.subscribe(() => picked.push('open-in-playlist'));
        menu.removeFromHistory.subscribe(() => picked.push('remove'));

        for (let index = 0; index < 4; index++) {
            await openAt(10, 20);
            rows()[index].click();
            fixture.detectChanges();
        }

        expect(picked).toEqual([
            'map-epg',
            'details',
            'open-in-playlist',
            'remove',
        ]);
    });

    it('offers Copy stream URL only where a list can give an address', async () => {
        const component = render({ showCopyStreamUrl: true });
        const copied = vi.fn();
        component.copyStreamUrl.subscribe(copied);
        await openAt(10, 10);

        expect(rowTexts()).toEqual(['content_copy PORTALS.COPY_STREAM_URL']);
        rows()[0].click();

        expect(copied).toHaveBeenCalledTimes(1);
    });

    it('offers to hide the channel only where the host asks for it', async () => {
        const menu = render({ showHide: true });
        const hide = vi.fn();
        menu.hide.subscribe(hide);

        await openAt(10, 20);

        expect(rowTexts()).toEqual([
            'visibility_off CHANNEL_VISIBILITY.HIDE_CHANNEL',
        ]);
        rows()[0].click();
        expect(hide).toHaveBeenCalledTimes(1);
    });

    it('offers the way back for a channel its source hides', async () => {
        const menu = render({ showUnhide: true });
        const unhide = vi.fn();
        menu.unhide.subscribe(unhide);

        await openAt(10, 20);

        expect(rowTexts()).toEqual([
            'visibility CHANNEL_VISIBILITY.SHOW_CHANNEL',
        ]);
        rows()[0].click();
        expect(unhide).toHaveBeenCalledTimes(1);
    });
});

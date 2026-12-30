import { TestBed } from '@angular/core/testing';
import {
    MAT_DIALOG_DATA,
    MatDialog,
    MatDialogRef,
} from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { ParentalLockService } from '@iptvnator/services';
import { CategorySelectionService } from '@iptvnator/services/category-selection';
import { NotificationService } from '@iptvnator/services/notifications';
import { setActivePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import { linkedGroups, linkedServer } from '../linked-groups.fixture';
import {
    GroupManagementDialogComponent,
    GroupManagementDialogResult,
} from './group-management-dialog/group-management-dialog.component';
import { GroupsViewComponent } from './groups-view.component';

vi.mock(
    '@iptvnator/services/source-sync/connection',
    async (importOriginal) => ({
        ...(await importOriginal<object>()),
        sourceConnection: vi.fn(),
    })
);

describe('linked group editor', () => {
    async function setup() {
        vi.mocked(sourceConnection).mockReturnValue(linkedServer);
        const snapshot = linkedGroups('source');
        const read = vi.fn().mockResolvedValue(snapshot);
        const save = vi.fn().mockResolvedValue(snapshot);
        const error = vi.fn();
        const closed = new Subject<GroupManagementDialogResult>();
        const open = vi.fn().mockReturnValue({ afterClosed: () => closed });
        const lock = {
            active: vi.fn(() => false),
            requestUnlock: async () => true,
            ensureLocksReadable: async () => true,
            lockedGroupTitles: () => ['Other'],
        };
        await TestBed.configureTestingModule({
            imports: [
                GroupsViewComponent,
                GroupManagementDialogComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: MatDialog, useValue: { open } },
                { provide: MatDialogRef, useValue: { close: vi.fn() } },
                {
                    provide: MAT_DIALOG_DATA,
                    useFactory: () => open.mock.calls[0][1].data,
                },
                { provide: ParentalLockService, useValue: lock },
                { provide: CategorySelectionService, useValue: { read, save } },
                { provide: NotificationService, useValue: { error } },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(GroupsViewComponent);
        const component = fixture.componentInstance;
        const inputs = {
            playlistId: 'source',
            groupedChannels: new Map(),
            channelEpgMap: new Map(),
            channelIconMap: new Map(),
            progressTick: 0,
            shouldShowEpg: false,
            managementGroups: [{ key: 'News', count: 1 }],
            lockedGroupTitles: [],
            hiddenGroupTitles: ['Other'],
        };
        for (const [key, value] of Object.entries(inputs))
            fixture.componentRef.setInput(key, value);
        const hidden = vi.fn();
        const locked = vi.fn();
        component.hiddenGroupTitlesChanged.subscribe(hidden);
        component.lockedGroupTitlesChanged.subscribe(locked);
        return {
            fixture,
            component,
            read,
            save,
            error,
            closed,
            open,
            hidden,
            locked,
            snapshot,
            lock,
        };
    }

    afterEach(() => setActivePersonalScope('shared'));

    it('opens from the server with the legacy local draft and keeps lock edits local', async () => {
        const { fixture, component, closed, open, snapshot, hidden, locked } =
            await setup();
        fixture.componentRef.setInput('legacyHiddenGroupTitles', ['Local']);
        await component.openGroupManagement();
        expect(open.mock.calls[0][1].data).toMatchObject({
            snapshot,
            hiddenGroupTitles: ['Local'],
        });
        closed.next({
            remoteSelectionSaved: true,
            hiddenGroupTitles: ['News'],
            lockedGroupTitles: ['Other'],
        });
        expect(hidden).not.toHaveBeenCalled();
        expect(locked).toHaveBeenCalledWith(['Other']);
    });

    it('drops stale selections and local lock edits after a profile change', async () => {
        const { component, closed, open, hidden, locked } = await setup();
        await component.openGroupManagement();
        expect(open.mock.calls[0][1].data.hiddenGroupTitles).toEqual(['Other']);
        setActivePersonalScope('profile:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
        closed.next({ hiddenGroupTitles: [], lockedGroupTitles: [] });
        expect(hidden).not.toHaveBeenCalled();
        expect(locked).not.toHaveBeenCalled();
    });

    it('refuses to write a draft once another source is open', async () => {
        const { fixture, component, save } = await setup();
        await component.openGroupManagement();
        const editor = TestBed.createComponent(
            GroupManagementDialogComponent
        ).componentInstance;
        editor.categories.update((rows) =>
            rows.map((row) => ({ ...row, selected: false }))
        );
        fixture.componentRef.setInput('playlistId', 'replacement');
        await editor.save();
        expect(save).not.toHaveBeenCalled();
    });

    it('discards a failed read after the group view was closed', async () => {
        const { fixture, component, read, open, error } = await setup();
        read.mockImplementationOnce(async () => {
            fixture.destroy();
            throw new Error('Offline');
        });
        await component.openGroupManagement();
        expect(open).not.toHaveBeenCalled();
        expect(error).not.toHaveBeenCalled();
    });

    it('does not open a stale or offline draft after a delayed selection read', async () => {
        const { component, read, open, error, lock, snapshot } = await setup();
        read.mockRejectedValueOnce(new Error('Offline')).mockImplementationOnce(
            async () => {
                lock.active.mockReturnValue(true);
                return snapshot;
            }
        );
        await component.openGroupManagement();
        expect(error).toHaveBeenCalledWith('PORTALS.CATALOG_LOAD_ERROR.TITLE');
        await component.openGroupManagement();
        expect(open).not.toHaveBeenCalled();
    });
});

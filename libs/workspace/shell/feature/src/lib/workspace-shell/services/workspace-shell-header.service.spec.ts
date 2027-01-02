import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { PlaylistRefreshActionService } from '@iptvnator/playlist/shared/ui';
import {
    CatalogCategoriesFoldService,
    LiveLayoutSidebarStateService,
    WorkspaceHeaderContextService,
} from '@iptvnator/portal/shared/util';
import { WORKSPACE_SHELL_ACTIONS } from '@iptvnator/workspace/shell/util';
import { WorkspacePortalStoresService } from './portal-stores/workspace-portal-stores.service';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import { WorkspaceShellRouteStateService } from './workspace-shell-route-state.service';

describe('WorkspaceShellHeaderService category column', () => {
    const context = signal<{ provider: string; playlistId: string } | null>({
        provider: 'xtreams',
        playlistId: 'portal-1',
    });
    const contextPanel = signal('category');
    const refreshPreparation = signal<{ playlistId: string } | null>(null);
    const storePlaylistId = signal('portal-1');
    const isAwaitingRestoreImport = signal(false);
    const isSourceSignalBlocked = signal(false);
    const loadedStore = {
        playlistId: storePlaylistId,
        isAwaitingRestoreImport,
        isSourceSignalBlocked,
    };
    const xtreamStore = signal<typeof loadedStore | null>(loadedStore);
    const activePlaylist = signal<{ _id: string } | null>(null);
    const navigate = jest.fn();
    const railFolded = signal(false);
    const hasDropdownHost = signal(true);
    const showRail = jest.fn();
    let service: WorkspaceShellHeaderService;

    beforeEach(() => {
        context.set({ provider: 'xtreams', playlistId: 'portal-1' });
        contextPanel.set('category');
        activePlaylist.set(null);
        navigate.mockClear();
        showRail.mockClear();
        railFolded.set(false);
        hasDropdownHost.set(true);
        refreshPreparation.set(null);
        storePlaylistId.set('portal-1');
        isAwaitingRestoreImport.set(false);
        isSourceSignalBlocked.set(false);
        xtreamStore.set(loadedStore);
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                WorkspaceShellHeaderService,
                { provide: Router, useValue: { navigate } },
                { provide: MatDialog, useValue: {} },
                { provide: WORKSPACE_SHELL_ACTIONS, useValue: {} },
                { provide: LiveLayoutSidebarStateService, useValue: {} },
                {
                    provide: CatalogCategoriesFoldService,
                    useValue: {
                        folded: railFolded,
                        hasDropdownHost,
                        show: showRail,
                    },
                },
                {
                    provide: WorkspaceHeaderContextService,
                    useValue: { action: signal(null) },
                },
                {
                    provide: PlaylistRefreshActionService,
                    useValue: { refreshPreparation },
                },
                {
                    provide: WorkspacePortalStoresService,
                    useValue: {
                        xtream: xtreamStore,
                    },
                },
                {
                    provide: WorkspaceShellRouteStateService,
                    useValue: {
                        currentContext: context,
                        contextPanel,
                        currentSection: signal('vod'),
                        activePlaylist,
                    },
                },
            ],
        });
        service = TestBed.inject(WorkspaceShellHeaderService);
    });

    it('freezes the column in place while a refresh prepares the routed source', () => {
        expect(service.isCategoryColumnFrozen()).toBe(false);

        refreshPreparation.set({ playlistId: 'portal-1' });
        expect(service.isCategoryColumnFrozen()).toBe(true);
        // Frozen, not hidden: hiding it shifted the content pane twice.
        expect(service.isCategoryColumnHidden()).toBe(false);

        refreshPreparation.set({ playlistId: 'portal-2' });
        expect(service.isCategoryColumnFrozen()).toBe(false);
    });

    it('keeps it frozen through the re-import that still gates every section', () => {
        isAwaitingRestoreImport.set(true);
        expect(service.isCategoryColumnFrozen()).toBe(true);

        // The store still holds the source the user left.
        storePlaylistId.set('portal-0');
        expect(service.isCategoryColumnFrozen()).toBe(false);
    });

    it('applies only to the category column of an Xtream source', () => {
        refreshPreparation.set({ playlistId: 'portal-1' });

        contextPanel.set('collection');
        expect(service.isCategoryColumnFrozen()).toBe(false);

        contextPanel.set('category');
        context.set({ provider: 'stalker', playlistId: 'portal-1' });
        expect(service.isCategoryColumnFrozen()).toBe(false);
    });

    it('leaves the column alone before the route or the store is there', () => {
        isAwaitingRestoreImport.set(true);

        xtreamStore.set(null);
        expect(service.isCategoryColumnFrozen()).toBe(false);

        xtreamStore.set(loadedStore);
        context.set(null);
        expect(service.isCategoryColumnFrozen()).toBe(false);
    });

    it('still hides the column for a source that cannot be reached', () => {
        isSourceSignalBlocked.set(true);
        expect(service.isCategoryColumnHidden()).toBe(true);
    });

    it('asks for the restore handle where a folded rail has no dropdown', () => {
        // Open rail, or the catalog's own title is the way to it.
        expect(service.showCatalogRailRestore()).toBe(false);
        railFolded.set(true);
        expect(service.showCatalogRailRestore()).toBe(false);

        // A title's details: no dropdown on screen.
        hasDropdownHost.set(false);
        expect(service.showCatalogRailRestore()).toBe(true);
        service.showCatalogRail();
        expect(showRail).toHaveBeenCalled();

        isSourceSignalBlocked.set(true);
        expect(service.showCatalogRailRestore()).toBe(false);
        isSourceSignalBlocked.set(false);
        contextPanel.set('collection');
        expect(service.showCatalogRailRestore()).toBe(false);
    });

    it('opens the channel editor of the source on screen', () => {
        service.openChannelEditor();
        expect(navigate).not.toHaveBeenCalled();

        activePlaylist.set({ _id: 'portal-1' });
        service.openChannelEditor();
        expect(navigate).toHaveBeenCalledWith([
            '/workspace',
            'sources',
            'portal-1',
            'channels',
        ]);
    });
});

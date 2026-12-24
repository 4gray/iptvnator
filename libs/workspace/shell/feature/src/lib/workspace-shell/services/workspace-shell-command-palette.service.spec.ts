import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { WorkspaceViewCommandService } from '@iptvnator/portal/shared/util';
import { SettingsSearchService } from '@iptvnator/workspace/shell/util/settings-search';
import { of } from 'rxjs';
import { RecentCommandsService } from '../../recent-commands';
import { WorkspacePlayerCommandsContributor } from '../../workspace-player-commands';
import type { CommandBuilderContext } from './helpers/workspace-shell-command-builders';
import { WorkspaceShellCommandPaletteService } from './workspace-shell-command-palette.service';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';

let chunkFails = false;

jest.mock('./helpers/workspace-command-palette-chunk', () => ({
    get WorkspaceCommandPaletteComponent() {
        if (chunkFails) {
            throw new Error('chunk failed');
        }
        return class FakePalette {};
    },
    buildCommandPaletteItems: (ctx: { route: string }) => [
        { id: `route:${ctx.route}`, visible: true, enabled: true },
    ],
    buildSettingsPaletteCommands: () => ({ commands: [], search: () => [] }),
}));

describe('WorkspaceShellCommandPaletteService', () => {
    let service: WorkspaceShellCommandPaletteService;
    let dialog: { open: jest.Mock };
    let resolveProbe: () => void;

    const request = (route: string, query = '') => ({
        ctx: { route } as unknown as CommandBuilderContext,
        query,
    });

    beforeEach(() => {
        chunkFails = false;
        dialog = {
            open: jest.fn(() => ({ afterClosed: () => of(undefined) })),
        };
        TestBed.configureTestingModule({
            providers: [
                WorkspaceShellCommandPaletteService,
                { provide: MatDialog, useValue: dialog },
                {
                    provide: WorkspaceViewCommandService,
                    useValue: { commands: () => [] },
                },
                {
                    provide: WorkspaceShellHeaderService,
                    useValue: { headerShortcut: () => null },
                },
                {
                    provide: RecentCommandsService,
                    useValue: { entries: () => [], record: jest.fn() },
                },
                {
                    provide: WorkspacePlayerCommandsContributor,
                    useValue: {
                        ensureEmbeddedMpvSupportLoaded: () =>
                            new Promise<void>((resolve) => {
                                resolveProbe = resolve;
                            }),
                    },
                },
                {
                    provide: SettingsSearchService,
                    useValue: {
                        ensureEmbeddedMpvSupportLoaded: () => undefined,
                    },
                },
            ],
        });
        service = TestBed.inject(WorkspaceShellCommandPaletteService);
    });

    it('reads the route and query once the palette has loaded', async () => {
        let current = request('dashboard');
        const opening = service.openCommandPalette(() => current);
        current = request('settings', 'theme');
        resolveProbe();
        await opening;

        const data = dialog.open.mock.calls[0]?.[1]?.data;
        expect(data.query).toBe('theme');
        expect(data.commands.map(({ id }: { id: string }) => id)).toEqual([
            'route:settings',
        ]);
    });

    it('labels a content search with the typed phrase and its scope', async () => {
        const translate = jest.fn(
            (key: string, params?: { query: string }) =>
                `${key}:${params?.query}`
        );
        const opening = service.openCommandPalette(() => ({
            ctx: {
                route: 'dashboard',
                translate,
            } as unknown as CommandBuilderContext,
            query: '',
        }));
        resolveProbe();
        await opening;

        const searchLabel = dialog.open.mock.calls[0]?.[1]?.data?.searchLabel;
        expect(searchLabel('global-search', 'news')).toBe(
            'WORKSPACE.COMMAND_PALETTE.SEARCH_ALL_SOURCES:news'
        );
        expect(searchLabel('playlist-search', 'news')).toBe(
            'WORKSPACE.COMMAND_PALETTE.SEARCH_THIS_SOURCE:news'
        );
    });

    it('skips a pending open that is no longer allowed', async () => {
        const opening = service.openCommandPalette(() => null);
        resolveProbe();
        await opening;

        expect(dialog.open).not.toHaveBeenCalled();
    });

    it('ignores a second request while the palette loads', async () => {
        const first = service.openCommandPalette(() => request('dashboard'));
        await service.openCommandPalette(() => request('dashboard'));
        resolveProbe();
        await first;

        expect(dialog.open).toHaveBeenCalledTimes(1);
    });

    it('stays closed and resolves when the palette fails to load', async () => {
        chunkFails = true;
        const opening = service.openCommandPalette(() => request('dashboard'));
        resolveProbe();

        await expect(opening).resolves.toBeUndefined();
        expect(dialog.open).not.toHaveBeenCalled();

        chunkFails = false;
        const retry = service.openCommandPalette(() => request('dashboard'));
        resolveProbe();
        await retry;
        expect(dialog.open).toHaveBeenCalledTimes(1);
    });
});

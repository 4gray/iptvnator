import { DestroyRef, inject, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import {
    WorkspaceCommandSelection,
    WorkspaceResolvedCommandItem,
    WorkspaceViewCommandService,
} from '@iptvnator/portal/shared/util';
import type {
    WorkspaceCommandPaletteComponent,
    WorkspaceCommandPaletteData,
} from '../../workspace-command-palette/workspace-command-palette.component';
import { RecentCommandsService } from '../../recent-commands';
import { WorkspacePlayerCommandsContributor } from '../../workspace-player-commands';
import { SettingsSearchService } from '@iptvnator/workspace/shell/util/settings-search';
import { WorkspaceShellHeaderService } from './workspace-shell-header.service';
import type { CommandBuilderContext } from './helpers/workspace-shell-command-builders';

type PaletteChunk = typeof import('./helpers/workspace-command-palette-chunk');

export interface CommandPaletteRequest {
    readonly ctx: CommandBuilderContext;
    readonly query: string;
}

function loadPaletteChunk(): Promise<PaletteChunk> {
    return import('./helpers/workspace-command-palette-chunk');
}

@Injectable()
export class WorkspaceShellCommandPaletteService {
    private readonly dialog = inject(MatDialog);
    private readonly viewCommands = inject(WorkspaceViewCommandService);
    private readonly header = inject(WorkspaceShellHeaderService);
    private readonly recentCommands = inject(RecentCommandsService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly playerCommands = inject(
        WorkspacePlayerCommandsContributor
    );
    private readonly settingsSearch = inject(SettingsSearchService);

    private commandPaletteRef: MatDialogRef<
        WorkspaceCommandPaletteComponent,
        WorkspaceCommandSelection | undefined
    > | null = null;
    private commandPaletteOpening = false;

    /** The commands the palette would show now, for specs and diagnostics. */
    async buildPaletteCommands(
        ctx: CommandBuilderContext
    ): Promise<WorkspaceResolvedCommandItem[]> {
        const { buildCommandPaletteItems } = await loadPaletteChunk();
        return buildCommandPaletteItems(
            ctx,
            this.viewCommands.commands(this.header.headerShortcut())
        );
    }

    /**
     * Opens the palette, or closes it when it is open. The dialog and the
     * command builders load on first use, together with the embedded MPV
     * probes that decide which player commands are shown. `request` is read
     * once they are there, so the palette shows the route the user is on
     * when it opens; it returns `null` when the palette must not open now
     * (for example, a modal drawer opened meanwhile).
     */
    async openCommandPalette(
        request: () => CommandPaletteRequest | null
    ): Promise<void> {
        if (this.commandPaletteRef) {
            this.commandPaletteRef.close();
            return;
        }

        if (this.commandPaletteOpening) {
            return;
        }

        this.commandPaletteOpening = true;
        const embeddedMpvSupportLoads = [
            this.playerCommands.ensureEmbeddedMpvSupportLoaded(),
            this.settingsSearch.ensureEmbeddedMpvSupportLoaded(),
        ].filter((load): load is Promise<void> => load !== undefined);
        try {
            const [chunk] = await Promise.all([
                loadPaletteChunk(),
                // A failed probe only hides its commands; it must not block
                // opening.
                ...embeddedMpvSupportLoads.map((load) =>
                    load.catch(() => undefined)
                ),
            ]);
            const current = request();
            if (current) {
                this.openResolvedCommandPalette(
                    chunk,
                    current.ctx,
                    current.query
                );
            }
        } catch {
            // A failed chunk fetch leaves the palette closed, like the other
            // dialogs that load on first use; the next press retries.
        } finally {
            this.commandPaletteOpening = false;
        }
    }

    private openResolvedCommandPalette(
        {
            WorkspaceCommandPaletteComponent,
            buildCommandPaletteItems,
            buildSettingsPaletteCommands,
        }: PaletteChunk,
        ctx: CommandBuilderContext,
        initialQuery: string
    ): void {
        if (this.commandPaletteRef) {
            return;
        }

        const settings = buildSettingsPaletteCommands(
            this.settingsSearch,
            ctx.translate
        );
        const commands = [
            ...buildCommandPaletteItems(
                ctx,
                this.viewCommands.commands(this.header.headerShortcut())
            ),
            ...settings.commands,
        ];
        const recentIds = this.recentCommands
            .entries()
            .map((entry) => entry.id);
        const dialogRef = this.dialog.open<
            WorkspaceCommandPaletteComponent,
            WorkspaceCommandPaletteData,
            WorkspaceCommandSelection | undefined
        >(WorkspaceCommandPaletteComponent, {
            width: 'min(760px, 92vw)',
            maxWidth: '92vw',
            panelClass: 'workspace-command-palette-overlay',
            autoFocus: false,
            data: {
                commands,
                query: initialQuery,
                recentIds,
                searchSettings: settings.search,
                searchLabel: (commandId, query) =>
                    ctx.translate(
                        commandId === 'global-search'
                            ? 'WORKSPACE.COMMAND_PALETTE.SEARCH_ALL_SOURCES'
                            : 'WORKSPACE.COMMAND_PALETTE.SEARCH_THIS_SOURCE',
                        { query }
                    ),
            },
        });
        this.commandPaletteRef = dialogRef;

        dialogRef
            .afterClosed()
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((selection) => {
                this.commandPaletteRef = null;
                if (!selection) {
                    return;
                }

                const command = commands.find(
                    (item) =>
                        item.id === selection.commandId &&
                        item.visible &&
                        item.enabled
                );
                if (!command) {
                    return;
                }

                command.run({ query: selection.query.trim() });
                this.recentCommands.record(command.id);
            });
    }
}

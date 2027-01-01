import {
    AfterViewInit,
    Component,
    ElementRef,
    computed,
    effect,
    inject,
    signal,
    viewChild,
    ChangeDetectionStrategy,
} from '@angular/core';
import {
    MAT_DIALOG_DATA,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
    WorkspaceCommandGroup,
    WorkspaceCommandSelection,
    WorkspaceResolvedCommandItem,
} from '@iptvnator/portal/shared/util';
import { foldSearchText } from '@iptvnator/shared/interfaces';
import { ImeInputDirective } from '@iptvnator/ui/components';

export interface WorkspaceCommandPaletteData {
    commands: WorkspaceResolvedCommandItem[];
    query?: string;
    recentIds?: readonly string[];
    /**
     * Ranked ids of the `settings` group commands matching a query. Settings
     * commands are listed only through this, never for an empty query.
     */
    searchSettings?: (query: string) => readonly string[];
    /**
     * Label of a content-search command for the typed phrase, for example
     * `Search for "news" in all sources`.
     */
    searchLabel?: (commandId: string, query: string) => string;
}

type PaletteSectionGroup = WorkspaceCommandGroup | 'recent' | 'search';

/**
 * Commands that take the typed phrase to a search page. They are offered for
 * every query, so a phrase that names no command still leads somewhere.
 */
const CONTENT_SEARCH_COMMAND_IDS: readonly string[] = [
    'playlist-search',
    'global-search',
];

interface WorkspaceCommandGroupSection {
    group: PaletteSectionGroup;
    items: WorkspaceResolvedCommandItem[];
}

@Component({
    selector: 'app-workspace-command-palette',
    imports: [ImeInputDirective, MatDialogModule, MatIconModule, TranslatePipe],
    templateUrl: './workspace-command-palette.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './workspace-command-palette.component.scss',
})
export class WorkspaceCommandPaletteComponent implements AfterViewInit {
    private readonly imeInput = viewChild(ImeInputDirective);
    private readonly dialogRef = inject(
        MatDialogRef<
            WorkspaceCommandPaletteComponent,
            WorkspaceCommandSelection | undefined
        >
    );
    private readonly data =
        inject<WorkspaceCommandPaletteData>(MAT_DIALOG_DATA);

    private readonly queryInputRef =
        viewChild<ElementRef<HTMLInputElement>>('queryInput');

    readonly shortcutLabel =
        typeof navigator !== 'undefined' &&
        /Mac|iPhone|iPad|iPod/i.test(navigator.platform)
            ? '\u2318K'
            : 'Ctrl+K';

    readonly query = signal(this.data?.query ?? '');
    readonly selectedIndex = signal(0);

    readonly visibleCommands = computed(() =>
        this.data.commands.filter((command) => command.visible)
    );

    readonly filteredCommands = computed(() => {
        const term = foldSearchText(this.query().trim());
        const commands = this.visibleCommands().filter(
            (command) => command.group !== 'settings'
        );

        if (!term) {
            return commands;
        }

        return commands.filter((command) => {
            const haystack = [
                command.label,
                command.description,
                ...(command.keywords ?? []),
            ].join(' ');

            return foldSearchText(haystack).includes(term);
        });
    });

    readonly recentSection = computed<WorkspaceCommandGroupSection | null>(
        () => {
            if (this.query().trim() !== '') {
                return null;
            }

            const recentIds = this.data?.recentIds ?? [];
            if (recentIds.length === 0) {
                return null;
            }

            const byId = new Map(
                this.visibleCommands().map((command) => [command.id, command])
            );
            const items = recentIds
                .map((id) => byId.get(id))
                .filter(
                    (command): command is WorkspaceResolvedCommandItem =>
                        !!command && command.enabled
                );

            return items.length === 0 ? null : { group: 'recent', items };
        }
    );

    readonly settingsSection = computed<WorkspaceCommandGroupSection | null>(
        () => {
            const query = this.query().trim();
            const searchSettings = this.data?.searchSettings;
            if (!query || !searchSettings) {
                return null;
            }

            const byId = new Map(
                this.visibleCommands().map((command) => [command.id, command])
            );
            const items = searchSettings(query)
                .map((id) => byId.get(id))
                .filter(
                    (command): command is WorkspaceResolvedCommandItem =>
                        command?.group === 'settings'
                );

            return items.length === 0 ? null : { group: 'settings', items };
        }
    );

    readonly searchSection = computed<WorkspaceCommandGroupSection | null>(
        () => {
            const query = this.query().trim();
            if (!query) {
                return null;
            }

            const listed = new Set(
                this.filteredCommands().map((command) => command.id)
            );
            const byId = new Map(
                this.visibleCommands().map((command) => [command.id, command])
            );
            const items = CONTENT_SEARCH_COMMAND_IDS.map((id) => byId.get(id))
                .filter(
                    (command): command is WorkspaceResolvedCommandItem =>
                        !!command && command.enabled && !listed.has(command.id)
                )
                .map((command) => ({
                    ...command,
                    label:
                        this.data.searchLabel?.(command.id, query) ??
                        command.label,
                    description: '',
                }));

            return items.length === 0 ? null : { group: 'search', items };
        }
    );

    readonly commandGroups = computed<WorkspaceCommandGroupSection[]>(() => {
        const commands = this.filteredCommands();
        const recent = this.recentSection();
        const excludedIds = new Set(
            recent ? recent.items.map((item) => item.id) : []
        );

        const buildSection = (
            group: WorkspaceCommandGroup
        ): WorkspaceCommandGroupSection | null => {
            const items = commands.filter(
                (command) =>
                    command.group === group && !excludedIds.has(command.id)
            );

            if (items.length === 0) {
                return null;
            }

            return { group, items };
        };

        const sections: WorkspaceCommandGroupSection[] = [];

        if (recent) {
            sections.push(recent);
        }

        const groups = [
            buildSection('view'),
            buildSection('playlist'),
            buildSection('global'),
        ].filter(
            (group): group is WorkspaceCommandGroupSection => group !== null
        );

        sections.push(...groups);

        const settings = this.settingsSection();
        if (settings) {
            sections.push(settings);
        }

        const search = this.searchSection();
        if (search) {
            sections.push(search);
        }

        return sections;
    });

    readonly flatCommands = computed(() =>
        this.commandGroups().reduce<WorkspaceResolvedCommandItem[]>(
            (items, group) => items.concat(group.items),
            []
        )
    );

    readonly selectableIndices = computed(() =>
        this.flatCommands()
            .map((command, index) => (command.enabled ? index : -1))
            .filter((index) => index >= 0)
    );

    constructor() {
        effect(() => {
            const items = this.flatCommands();
            if (items.length === 0) {
                this.selectedIndex.set(-1);
                return;
            }

            const selectableIndices = this.selectableIndices();
            if (selectableIndices.length === 0) {
                this.selectedIndex.set(-1);
                return;
            }

            const currentIndex = this.selectedIndex();
            if (!selectableIndices.includes(currentIndex)) {
                this.selectedIndex.set(selectableIndices[0]);
            }
        });
    }

    ngAfterViewInit(): void {
        queueMicrotask(() => {
            this.queryInputRef()?.nativeElement.focus();
            this.queryInputRef()?.nativeElement.select();
        });
    }

    onQueryInput(event: Event): void {
        const target = event.target as HTMLInputElement | null;
        this.query.set(target?.value ?? '');
    }

    onInputKeydown(event: KeyboardEvent): void {
        // The keys belong to the input method; the dialog's Escape and the
        // shell's shortcuts must not see them either.
        if (this.imeInput()?.isCompositionKey(event)) {
            event.stopPropagation();
            return;
        }

        if (event.key === 'ArrowDown') {
            event.preventDefault();
            this.moveSelection(1);
            return;
        }

        if (event.key === 'ArrowUp') {
            event.preventDefault();
            this.moveSelection(-1);
            return;
        }

        if (event.key === 'Enter') {
            event.preventDefault();
            this.selectCurrent();
            return;
        }

        if (event.key === 'Escape') {
            event.preventDefault();
            this.dialogRef.close();
        }
    }

    onCommandHover(command: WorkspaceResolvedCommandItem): void {
        if (!command.enabled) {
            return;
        }

        const index = this.flatCommands().findIndex(
            (item) => item.id === command.id
        );
        if (index >= 0) {
            this.selectedIndex.set(index);
        }
    }

    onCommandClick(command: WorkspaceResolvedCommandItem): void {
        if (!command.enabled) {
            return;
        }

        this.dialogRef.close({
            commandId: command.id,
            query: this.query().trim(),
        });
    }

    isCommandSelected(command: WorkspaceResolvedCommandItem): boolean {
        const index = this.flatCommands().findIndex(
            (item) => item.id === command.id
        );
        return index >= 0 && this.selectedIndex() === index;
    }

    getGroupTitleKey(group: PaletteSectionGroup): string {
        if (group === 'recent') {
            return 'WORKSPACE.COMMAND_PALETTE.GROUP_RECENT';
        }
        if (group === 'view') {
            return 'WORKSPACE.COMMAND_PALETTE.GROUP_VIEW';
        }
        if (group === 'playlist') {
            return 'PORTALS.THIS_PLAYLIST';
        }
        if (group === 'settings') {
            return 'WORKSPACE.COMMAND_PALETTE.GROUP_SETTINGS';
        }
        if (group === 'search') {
            return 'WORKSPACE.COMMAND_PALETTE.GROUP_SEARCH';
        }
        return 'WORKSPACE.COMMAND_PALETTE.GROUP_GLOBAL';
    }

    private moveSelection(direction: 1 | -1): void {
        const selectableIndices = this.selectableIndices();
        if (selectableIndices.length === 0) {
            return;
        }

        const currentPosition = selectableIndices.indexOf(this.selectedIndex());
        const nextPosition =
            currentPosition === -1
                ? direction === 1
                    ? 0
                    : selectableIndices.length - 1
                : (currentPosition + direction + selectableIndices.length) %
                  selectableIndices.length;

        this.selectedIndex.set(selectableIndices[nextPosition]);
    }

    private selectCurrent(): void {
        const items = this.flatCommands();
        if (items.length === 0) {
            return;
        }

        const index = this.selectedIndex();
        if (index < 0 || index >= items.length) {
            return;
        }

        this.onCommandClick(items[index]);
    }
}

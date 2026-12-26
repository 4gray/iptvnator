import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import { KeyboardShortcutDisplayGroup } from '@iptvnator/portal/shared/util';
import {
    DialogHeaderEndDirective,
    DialogShellComponent,
} from '@iptvnator/ui/components';

export interface WorkspaceKeyboardShortcutsDialogData {
    groups: readonly KeyboardShortcutDisplayGroup[];
    platformLabelKey: string;
}

@Component({
    selector: 'app-workspace-keyboard-shortcuts-dialog',
    imports: [DialogHeaderEndDirective, DialogShellComponent, TranslatePipe],
    templateUrl: './workspace-keyboard-shortcuts-dialog.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './workspace-keyboard-shortcuts-dialog.component.scss',
})
export class WorkspaceKeyboardShortcutsDialogComponent {
    readonly data =
        inject<WorkspaceKeyboardShortcutsDialogData>(MAT_DIALOG_DATA);

    readonly groups = this.data.groups;
}

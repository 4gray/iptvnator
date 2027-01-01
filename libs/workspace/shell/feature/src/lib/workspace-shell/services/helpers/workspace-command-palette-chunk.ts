/**
 * Everything the command palette needs only once it opens: the dialog and
 * the command builders. The palette opens on Ctrl/Cmd+K or a click, so this
 * file is loaded on first use instead of with the shell.
 */
export { WorkspaceCommandPaletteComponent } from '../../../workspace-command-palette/workspace-command-palette.component';
export { buildSettingsPaletteCommands } from './workspace-settings-commands';
export { buildCommandPaletteItems } from './workspace-shell-command-builders';

import { computed, Injectable, signal } from '@angular/core';

export interface HandheldSettingsController {
    handheldSettings: () => boolean;
    settingsIndexOpen: () => boolean;
    openSettingsIndex: () => boolean;
    selectSettingsSection: () => void;
}

/**
 * Open/closed state of the workspace context panel when it renders as an
 * off-canvas drawer (phone widths, ≤640px). On wider viewports the panel is
 * always visible beside the content and this state has no visual effect —
 * the drawer styles only apply inside the phone media query, so the service
 * can stay viewport-agnostic.
 *
 * Root-provided from the shell's util lib so consumers outside the shell's
 * element injector — AppComponent's global Ctrl/Cmd+R shortcut, the Embedded
 * MPV overlay-visibility gate — can also observe the modal state without
 * pulling the lazy shell feature chunk into the eager bundle. The context
 * panels inject it optionally: closing after a selection is a drawer-only
 * concern, and several selections (Stalker ITV/radio categories, settings
 * sections, sources filters, collection filters) update stores without
 * navigating, so a NavigationEnd listener alone cannot cover them.
 */
@Injectable({ providedIn: 'root' })
export class WorkspaceShellContextDrawerService {
    private readonly openState = signal(false);
    readonly isOpen = this.openState.asReadonly();
    private readonly handheld = signal<HandheldSettingsController | null>(null);
    readonly handheldSettings = computed(
        () => this.handheld()?.handheldSettings() ?? false
    );
    readonly settingsIndexOpen = computed(
        () => this.handheld()?.settingsIndexOpen() ?? false
    );

    attachHandheldSettings(controller: HandheldSettingsController): () => void {
        this.handheld.set(controller);
        return () => {
            if (this.handheld() === controller) this.handheld.set(null);
        };
    }

    /** Return to the existing section index instead of exiting Settings. */
    openSettingsIndex(): boolean {
        return this.handheld()?.openSettingsIndex() ?? false;
    }

    selectSettingsSection(): void {
        this.handheld()?.selectSettingsSection();
        this.close();
    }

    toggle(): void {
        if (this.openSettingsIndex()) return;
        this.openState.update((open) => !open);
    }

    /**
     * Opens the drawer. Only meaningful at phone widths; on wider viewports
     * the panel is in flow and the styles ignore this state.
     */
    open(): void {
        this.openState.set(true);
    }

    close(): void {
        this.openState.set(false);
    }
}

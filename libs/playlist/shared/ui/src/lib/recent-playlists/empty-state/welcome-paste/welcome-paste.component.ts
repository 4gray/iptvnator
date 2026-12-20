import {
    ChangeDetectionStrategy,
    Component,
    computed,
    output,
    signal,
} from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SOURCE_TYPE_ICONS } from '@iptvnator/shared/interfaces';
import {
    detectProviderImportCandidates,
    type ProviderImportKind,
} from '@iptvnator/shared/interfaces/provider-import';

const KIND_ICONS: Record<ProviderImportKind, string> = {
    xtream: SOURCE_TYPE_ICONS.xtream,
    stalker: SOURCE_TYPE_ICONS.stalker,
    'm3u-url': SOURCE_TYPE_ICONS['m3u-url'],
    'm3u-text': SOURCE_TYPE_ICONS['m3u-text'],
};

/** The same names the add-source dialog gives these import methods. */
const KIND_LABEL_KEYS: Record<ProviderImportKind, string> = {
    xtream: 'HOME.ADD_PLAYLIST.METHOD_XTREAM_LABEL',
    stalker: 'WORKSPACE.SHELL.STALKER_PORTAL',
    'm3u-url': 'HOME.ADD_PLAYLIST.METHOD_URL_LABEL',
    'm3u-text': 'HOME.ADD_PLAYLIST.METHOD_TEXT_LABEL',
};

/**
 * The welcome's one field: paste a playlist link, or the whole message a
 * provider sent, and the add-source dialog opens on the matching form,
 * prefilled. Detection runs locally as the user types and only names what
 * it found; nothing is added before the user confirms the form.
 *
 * With the field empty the button opens the dialog as the old "Add source"
 * button did.
 */
@Component({
    selector: 'app-welcome-paste',
    templateUrl: './welcome-paste.component.html',
    styleUrl: './welcome-paste.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [MatButton, MatIcon, TranslatePipe],
})
export class WelcomePasteComponent {
    /** The trimmed paste, for the dialog to detect and prefill from. */
    readonly pasteSubmitted = output<string>();
    /** Submitted with nothing pasted: open the dialog on its first method. */
    readonly addClicked = output<void>();

    protected readonly fieldId = `welcome-paste-${nextId++}`;
    protected readonly text = signal('');

    protected readonly trimmed = computed(() => this.text().trim());
    protected readonly candidates = computed(() =>
        detectProviderImportCandidates(this.trimmed())
    );
    /** One kind for the hint; several accounts still read as one source type. */
    protected readonly found = computed(() => {
        const candidates = this.candidates();
        if (candidates.length === 0) return null;
        const kinds = new Set(candidates.map((item) => item.kind));
        const kind = candidates[0].kind;
        return {
            icon: KIND_ICONS[kind],
            labelKey: KIND_LABEL_KEYS[kind],
            several: candidates.length > 1 || kinds.size > 1,
        };
    });
    protected readonly state = computed<'empty' | 'found' | 'none'>(() => {
        if (!this.trimmed()) return 'empty';
        return this.found() ? 'found' : 'none';
    });

    protected onInput(event: Event): void {
        const field = event.target as HTMLTextAreaElement;
        this.text.set(field.value);
        // One line until a whole message lands in it; CSS caps the height.
        // (`field-sizing: content` also sizes to the placeholder, which
        // opens a second line on an empty field.)
        field.style.height = 'auto';
        field.style.height = `${field.scrollHeight}px`;
    }

    /** Enter submits, Shift+Enter breaks the line of a pasted message. */
    protected onEnter(event: Event): void {
        const key = event as KeyboardEvent;
        if (key.shiftKey || key.isComposing) return;
        event.preventDefault();
        this.submit();
    }

    protected submit(): void {
        const text = this.trimmed();
        if (text) this.pasteSubmitted.emit(text);
        else this.addClicked.emit();
    }
}

let nextId = 0;

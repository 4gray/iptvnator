import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    signal,
    viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCheckboxModule } from '@angular/material/checkbox';
import {
    MAT_DIALOG_DATA,
    MatDialog,
    MatDialogModule,
    MatDialogRef,
} from '@angular/material/dialog';
import { ErrorStateMatcher } from '@angular/material/core';
import { TranslatePipe } from '@ngx-translate/core';
import {
    isValidParentalLockPin,
    PARENTAL_LOCK_PIN_MAX_LENGTH,
    PARENTAL_LOCK_PIN_MIN_LENGTH,
} from '@iptvnator/shared/interfaces';
import {
    DEFAULT_PROFILE_ID,
    PROFILE_NAME_MAX_LENGTH,
    type ServerProfile,
} from '@iptvnator/shared/interfaces/profiles';
import { ImeInputDirective } from '@iptvnator/ui/components';
import {
    RadioGroupDirective,
    RadioOptionDirective,
} from '@iptvnator/ui/components/radio-group';
import {
    DialogFooterDirective,
    DialogShellComponent,
} from '@iptvnator/ui/dialog';
import { dialogSize } from '@iptvnator/ui/dialog/dialog-size';
import type { ProfilesError } from '@iptvnator/services/profiles';
import {
    isSingleEmoji,
    PROFILE_EMOJI_CHOICES,
    PROFILE_SWATCHES,
    profileInitial,
} from '@iptvnator/workspace/profiles/util';
import {
    profileErrorMessage,
    type ProfileErrorMessage,
} from '@iptvnator/workspace/profiles/ui';
import { ProfileAvatarComponent } from '@iptvnator/workspace/profiles/ui';
import {
    FieldComponent,
    FieldControlDirective,
} from '@iptvnator/ui/components/form-field';

export interface SettingsProfileDialogData {
    /** Absent when adding. */
    readonly profile?: ServerProfile;
    /** The colour a new profile starts with. */
    readonly suggestedColour: string;
    /**
     * Sends the form. `null` closes the dialog; an error keeps it open with
     * the draft and shows the message; `'cancelled'` keeps it open silently.
     */
    readonly submit: (
        form: SettingsProfileFormResult
    ) => Promise<ProfilesError | 'cancelled' | null>;
}

/** What the form decided; `pin` undefined = unchanged, null = remove. */
export interface SettingsProfileFormResult {
    readonly name: string;
    readonly colour: string;
    /** `null` removes the emoji. */
    readonly emoji: string | null;
    readonly kids: boolean;
    readonly pin: string | null | undefined;
}

type FieldError = 'name' | 'emoji' | 'pin';

/** The add and edit form of one profile. Talks to no server: the caller saves. */
/** With the letter cell: one row of twelve on desktop, two of six on a phone. */
const EMOJI_FIRST_ROW = 11;

@Component({
    selector: 'app-settings-profile-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './settings-profile-dialog.component.html',
    styleUrl: './settings-profile-dialog.component.scss',
    imports: [
        FieldComponent,
        FieldControlDirective,
        DialogFooterDirective,
        DialogShellComponent,
        FormsModule,
        ImeInputDirective,
        MatButtonModule,
        MatIconModule,
        MatCheckboxModule,
        MatDialogModule,
        ProfileAvatarComponent,
        RadioGroupDirective,
        RadioOptionDirective,
        TranslatePipe,
    ],
})
export class SettingsProfileDialogComponent {
    readonly data = inject<SettingsProfileDialogData>(MAT_DIALOG_DATA);
    private readonly dialogRef = inject(
        MatDialogRef<SettingsProfileDialogComponent, boolean>
    );
    private readonly imeInput = viewChild(ImeInputDirective);

    readonly existing = this.data.profile;
    readonly isDefault = this.existing?.id === DEFAULT_PROFILE_ID;
    readonly nameMax = PROFILE_NAME_MAX_LENGTH;
    readonly pinMin = PARENTAL_LOCK_PIN_MIN_LENGTH;
    readonly pinMax = PARENTAL_LOCK_PIN_MAX_LENGTH;
    readonly swatches = PROFILE_SWATCHES.map((accent) => ({
        id: accent.id,
        hex: accent.hex,
        labelKey: `THEMES.ACCENT_${accent.id.toUpperCase()}`,
    }));

    readonly name = signal(this.existing?.name ?? '');
    readonly colour = signal(
        this.existing?.colour ?? this.data.suggestedColour
    );
    readonly emoji = signal(this.existing?.emoji ?? '');
    /**
     * One row of emoji until "More" is pressed; open from the start when the
     * profile's emoji is not on that row, so the selection is never hidden.
     */
    readonly emojiExpanded = signal(
        !!this.emoji() &&
            !PROFILE_EMOJI_CHOICES.slice(0, EMOJI_FIRST_ROW).includes(
                this.emoji()
            )
    );
    readonly shownEmoji = computed(() =>
        this.emojiExpanded()
            ? PROFILE_EMOJI_CHOICES
            : PROFILE_EMOJI_CHOICES.slice(0, EMOJI_FIRST_ROW)
    );
    readonly kids = signal(this.existing?.kids ?? false);
    readonly pin = signal('');
    readonly removePin = signal(false);
    readonly refused = signal<FieldError | null>(null);
    readonly busy = signal(false);
    readonly failure = signal<ProfileErrorMessage | null>(null);
    /** Shows a field's error once the form refused it; the fields carry no validators. */
    readonly matcher: Record<FieldError, ErrorStateMatcher> = {
        name: { isErrorState: () => this.refused() === 'name' },
        emoji: { isErrorState: () => this.emojiRefused() },
        pin: { isErrorState: () => this.refused() === 'pin' },
    };

    readonly hasPin = this.existing?.hasPin ?? false;
    readonly trimmedName = computed(() => this.name().trim());
    /** The letter the avatar shows without an emoji, also the grid's first cell. */
    readonly initial = computed(() => profileInitial(this.name()));
    /** Typed text that is not one emoji is refused at once, not only on Save. */
    readonly emojiRefused = computed(() => {
        const emoji = this.emoji().trim();
        return this.refused() === 'emoji' || (!!emoji && !isSingleEmoji(emoji));
    });
    /** The preview never draws refused text: it falls back to the letter. */
    readonly previewEmoji = computed(() =>
        this.emojiRefused() ? null : this.emoji().trim() || null
    );
    readonly pinDisabled = computed(() => this.kids());
    readonly showRemovePin = this.hasPin;

    onNameEnter(event: Event): void {
        if (this.imeInput()?.isCompositionKey(event)) event.preventDefault();
    }

    pickEmoji(emoji: string): void {
        this.emoji.set(emoji);
        this.clearRefusal('emoji');
    }

    onPinInput(value: string): void {
        this.pin.set(value.replace(/\D/g, '').slice(0, this.pinMax));
        if (this.pin()) this.removePin.set(false);
        this.clearRefusal('pin');
    }

    setKids(checked: boolean): void {
        this.kids.set(checked);
        if (checked) {
            this.pin.set('');
            this.removePin.set(false);
        }
    }

    setRemovePin(checked: boolean): void {
        this.removePin.set(checked);
        if (checked) this.pin.set('');
    }

    clearRefusal(field: FieldError): void {
        if (this.refused() === field) this.refused.set(null);
    }

    static open(
        dialog: MatDialog,
        data: SettingsProfileDialogData
    ): MatDialogRef<SettingsProfileDialogComponent, boolean | undefined> {
        return dialog.open(SettingsProfileDialogComponent, {
            ...dialogSize('md'),
            data,
            autoFocus: 'input',
            restoreFocus: true,
        });
    }

    async save(): Promise<void> {
        if (this.busy()) return;
        const name = this.trimmedName();
        const emoji = this.emoji().trim();
        const pin = this.pin();
        if (!name || name.length > this.nameMax) return this.refuse('name');
        if (emoji && !isSingleEmoji(emoji)) return this.refuse('emoji');
        if (pin && !isValidParentalLockPin(pin)) return this.refuse('pin');
        this.failure.set(null);
        this.busy.set(true);
        // Closing now would hide a write that may still succeed.
        this.dialogRef.disableClose = true;
        try {
            const outcome = await this.data.submit({
                name,
                colour: this.colour(),
                emoji: emoji || null,
                kids: this.kids(),
                pin: this.kids()
                    ? this.hasPin
                        ? null
                        : undefined
                    : this.removePin()
                      ? null
                      : pin || undefined,
            });
            if (outcome === null) this.dialogRef.close(true);
            else if (outcome !== 'cancelled')
                this.failure.set(profileErrorMessage(outcome));
        } finally {
            this.busy.set(false);
            this.dialogRef.disableClose = false;
        }
    }

    cancel(): void {
        this.dialogRef.close(undefined);
    }

    private refuse(field: FieldError): void {
        this.refused.set(field);
    }
}

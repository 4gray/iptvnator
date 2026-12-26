import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import {
    SettingsProfileDialogComponent,
    type SettingsProfileDialogData,
} from './settings-profile-dialog.component';

function setup(
    submit: SettingsProfileDialogData['submit'] = async () => null,
    profile?: SettingsProfileDialogData['profile']
) {
    const close = vi.fn();
    const ref = { close, disableClose: false };
    TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot(), SettingsProfileDialogComponent],
        providers: [
            {
                provide: MAT_DIALOG_DATA,
                useValue: {
                    suggestedColour: '#3b82f6',
                    submit,
                    ...(profile ? { profile } : {}),
                } satisfies SettingsProfileDialogData,
            },
            { provide: MatDialogRef, useValue: ref },
        ],
    });
    const fixture = TestBed.createComponent(SettingsProfileDialogComponent);
    fixture.componentInstance.name.set('Synthetic Ana');
    fixture.detectChanges();
    return { fixture, close, ref, el: fixture.nativeElement as HTMLElement };
}

describe('SettingsProfileDialogComponent', () => {
    it('draws the PIN as a countable code, like the other PIN dialogs', () => {
        const { el } = setup(async () => null);
        const pin = el.querySelector('[data-test-id="profile-pin"]')!;
        expect(pin.closest('app-field')!.classList).toContain('app-field--pin');
    });

    it('shows an example name while the field is empty', () => {
        const { el } = setup(async () => null);
        expect(
            el
                .querySelector('[data-test-id="profile-name"]')
                ?.getAttribute('placeholder')
        ).toBe('SETTINGS.PROFILES.NAME_PLACEHOLDER');
    });

    it('picks an emoji from the grid and goes back to the letter', () => {
        const { el, fixture } = setup(async () => null);
        const cell = (id: string) =>
            el.querySelector<HTMLButtonElement>(`[data-test-id="${id}"]`)!;
        const avatar = () =>
            el.querySelector('app-profile-avatar')!.textContent!.trim();
        expect(cell('profile-emoji-letter').textContent!.trim()).toBe('S');
        expect(cell('profile-emoji-letter').getAttribute('aria-checked')).toBe(
            'true'
        );

        cell('profile-emoji-🦊').click();
        fixture.detectChanges();
        expect(fixture.componentInstance.emoji()).toBe('🦊');
        expect(avatar()).toBe('🦊');
        expect(cell('profile-emoji-🦊').getAttribute('aria-checked')).toBe(
            'true'
        );

        cell('profile-emoji-letter').click();
        fixture.detectChanges();
        expect(fixture.componentInstance.emoji()).toBe('');
        expect(avatar()).toBe('S');
    });

    it('shows one row of emoji and keeps the rest and the paste field behind More', async () => {
        const { el, fixture } = setup();
        const cells = () =>
            el.querySelectorAll('.profile-dialog__emoji').length;
        const more = el.querySelector<HTMLButtonElement>(
            '[data-test-id="profile-emoji-more"]'
        )!;
        const custom = el.querySelector<HTMLElement>('#profile-emoji-custom')!;
        expect(cells()).toBe(12);
        expect(custom.hidden).toBe(true);
        expect(more.getAttribute('aria-expanded')).toBe('false');
        more.click();
        fixture.detectChanges();
        expect(cells()).toBe(32);
        expect(custom.hidden).toBe(false);
        expect(more.getAttribute('aria-expanded')).toBe('true');
    });

    it('opens the full list at once when the profile has an emoji outside the first row', async () => {
        const { el } = setup(undefined, {
            id: 'synthetic-kai',
            scope: 'profile:synthetic-kai',
            name: 'Synthetic Kai',
            colour: '#14b8a6',
            emoji: '🧸',
            hasPin: false,
            kids: false,
            sortOrder: 0,
        });
        expect(el.querySelectorAll('.profile-dialog__emoji').length).toBe(32);
        expect(
            el.querySelector<HTMLElement>('#profile-emoji-custom')!.hidden
        ).toBe(false);
    });

    it('refuses typed text at once and keeps it out of the preview', async () => {
        const submit = vi.fn(async () => null);
        const { el, fixture } = setup(submit);
        fixture.componentInstance.emoji.set(':smile:');
        fixture.detectChanges();
        const input = el.querySelector('[data-test-id="profile-emoji"]')!;
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(
            el.querySelector(`#${input.getAttribute('aria-describedby')}`)
                ?.textContent
        ).toContain('PROFILES.ERRORS.INVALID_EMOJI');
        expect(
            el.querySelector('app-profile-avatar')!.textContent!.trim()
        ).toBe('S');
        await fixture.componentInstance.save();
        expect(submit).not.toHaveBeenCalled();

        // A pasted emoji that is not in the grid is accepted.
        fixture.componentInstance.pickEmoji('🐙');
        fixture.detectChanges();
        expect(input.getAttribute('aria-invalid')).toBe('false');
        expect(
            el.querySelector('app-profile-avatar')!.textContent!.trim()
        ).toBe('🐙');
    });

    it('explains the parental PIN only once Kids is ticked', () => {
        const { el, fixture } = setup(async () => null);
        const note = () =>
            el.querySelector('[data-test-id="profile-kids-parental-note"]');
        expect(note()).toBeNull();
        fixture.componentInstance.setKids(true);
        fixture.detectChanges();
        expect(note()).toBeTruthy();
    });

    it('closes with true once the save went through', async () => {
        const { fixture, close } = setup(async () => null);
        await fixture.componentInstance.save();
        expect(close).toHaveBeenCalledWith(true);
    });

    it('stays open with the draft and shows the error when the save fails', async () => {
        const submit = vi.fn(async () => ({
            code: 'profile_name_taken' as const,
        }));
        const { fixture, close, el, ref } = setup(submit);
        await fixture.componentInstance.save();
        fixture.detectChanges();
        expect(close).not.toHaveBeenCalled();
        expect(fixture.componentInstance.name()).toBe('Synthetic Ana');
        expect(
            el.querySelector('[data-test-id="profile-form-error"]')?.textContent
        ).toContain('PROFILES.ERRORS.NAME_TAKEN');
        expect(ref.disableClose).toBe(false);
        // Saving again retries with the same draft.
        await fixture.componentInstance.save();
        expect(submit).toHaveBeenCalledTimes(2);
    });

    it('stays open without a message when the follow-up prompt was cancelled', async () => {
        const { fixture, close, el } = setup(async () => 'cancelled');
        await fixture.componentInstance.save();
        fixture.detectChanges();
        expect(close).not.toHaveBeenCalled();
        expect(
            el.querySelector('[data-test-id="profile-form-error"]')
        ).toBeNull();
    });

    it('does not send an invalid form', async () => {
        const submit = vi.fn(async () => null);
        const { fixture } = setup(submit);
        fixture.componentInstance.name.set('  ');
        await fixture.componentInstance.save();
        expect(submit).not.toHaveBeenCalled();
    });

    it('marks the refused field and shows its message under it', async () => {
        const { fixture, el } = setup(vi.fn(async () => null));
        fixture.componentInstance.name.set('  ');
        await fixture.componentInstance.save();
        fixture.detectChanges();
        const name = el.querySelector(
            '[data-test-id="profile-name"]'
        ) as HTMLInputElement;
        expect(name.getAttribute('aria-invalid')).toBe('true');
        const message = el.querySelector(
            `#${name.getAttribute('aria-describedby')}`
        );
        expect(message?.textContent).toContain(
            'SETTINGS.PROFILES.NAME_REQUIRED'
        );

        // Typing clears the refusal.
        fixture.componentInstance.clearRefusal('name');
        fixture.detectChanges();
        expect(name.getAttribute('aria-invalid')).toBe('false');
    });
});

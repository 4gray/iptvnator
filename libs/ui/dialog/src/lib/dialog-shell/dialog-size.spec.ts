import {
    DIALOG_PHONE_FULL_PANEL,
    DIALOG_WIDTHS,
    dialogSize,
} from './dialog-size';

describe('dialogSize', () => {
    it('keeps a confirmation a small centred window on every screen', () => {
        expect(dialogSize('sm')).toEqual({
            width: DIALOG_WIDTHS.sm,
            maxWidth: 'calc(100vw - 32px)',
            maxHeight: 'calc(100vh - 32px)',
        });
    });

    it.each(['md', 'lg'] as const)(
        'owns the width, the viewport limits and the phone pane of %s',
        (size) => {
            expect(dialogSize(size)).toEqual({
                width: DIALOG_WIDTHS[size],
                maxWidth: 'calc(100vw - 32px)',
                maxHeight: 'calc(100vh - 32px)',
                panelClass: DIALOG_PHONE_FULL_PANEL,
            });
        }
    );

    it('lets the call site override a limit by spreading the preset first', () => {
        expect({ ...dialogSize('md'), maxHeight: '90vh' }).toMatchObject({
            width: '560px',
            maxHeight: '90vh',
        });
    });
});

import { signal as state } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { SourceChoiceService } from '@iptvnator/portal/shared/data-access';
import { ParentalLockService } from '@iptvnator/services';
import type { LibraryCopy } from '@iptvnator/shared/interfaces';
import { LibraryCopiesDialogComponent } from './library-copies-dialog.component';
import {
    LibraryCopyCheckService,
    type LibraryCopyCheck,
} from './library-copy-check.service';

const copies = ['one', 'two', 'three'].map((playlistId): LibraryCopy => ({
    playlistId,
    playlistName: `Source ${playlistId}`,
    xtreamId: 1,
    categoryId: 1,
    rawTitle: 'Synthetic Signal',
    language: 'en',
    subtitles: null,
    quality: playlistId === 'one' ? 'HD' : null,
}));

describe('LibraryCopiesDialogComponent', () => {
    let report: (copy: LibraryCopy, result: LibraryCopyCheck) => void;
    let finish: () => void;
    let signal: AbortSignal;
    const known = jest.fn();
    const ref = { close: jest.fn() };
    const lockVersion = state(0);

    const create = () => {
        TestBed.configureTestingModule({
            imports: [LibraryCopiesDialogComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        title: 'Synthetic Signal',
                        kind: 'movie',
                        copies,
                        languageName: () => 'English',
                    },
                },
                { provide: MatDialogRef, useValue: ref },
                {
                    provide: ParentalLockService,
                    useValue: { version: lockVersion },
                },
                {
                    provide: SourceChoiceService,
                    useValue: { knownStatus: () => undefined },
                },
                {
                    provide: LibraryCopyCheckService,
                    useValue: {
                        known,
                        checkAll: (
                            _kind: string,
                            _copies: unknown,
                            closed: AbortSignal,
                            callback: typeof report
                        ) => {
                            signal = closed;
                            report = callback;
                            return new Promise<void>(
                                (resolve) => (finish = resolve)
                            );
                        },
                    },
                },
            ],
        });
        const fixture = TestBed.createComponent(LibraryCopiesDialogComponent);
        fixture.detectChanges();
        const root = fixture.nativeElement as HTMLElement;
        const all = (id: string) =>
            Array.from(
                root.querySelectorAll<HTMLElement>(`[data-test-id="${id}"]`)
            );
        return { fixture, all };
    };

    beforeEach(() => {
        known.mockReset().mockReturnValue(null);
        ref.close.mockReset();
    });

    it('shows what each copy answered, and the quality the source states', async () => {
        const { fixture, all } = create();
        const rows = () => all('library-copy').map((row) => row.textContent);
        expect(all('library-copy-quality').map((q) => q.textContent)).toEqual([
            'HD',
        ]);

        all('library-copies-check')[0].click();
        fixture.detectChanges();
        expect(rows()[0]).toContain('PROBE_CHECKING');

        report(copies[0], { probe: { status: 'ok' }, quality: '1080p' });
        report(copies[1], { probe: { status: 'fail' }, quality: null });
        report(copies[2], { probe: { status: 'unknown' }, quality: null });
        finish();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(rows()[0]).toContain('PROBE_OK');
        expect(rows()[0]).toContain('1080p');
        expect(rows()[1]).toContain('PROBE_FAIL');
        expect(rows()[2]).toContain('COPY_NOT_CHECKED');
        expect(fixture.componentInstance.available()).toBe(1);
        expect(all('library-copies-checked')[0].textContent).toContain(
            'COPIES_CHECKED'
        );
        // A copy that did not answer can still be opened.
        all('library-copy')[1].click();
        expect(ref.close).toHaveBeenCalledWith(copies[1]);
    });

    it('shows a recent check at once and stops a running one on close', () => {
        known.mockImplementation((_kind, copy) =>
            copy === copies[0]
                ? { probe: { status: 'ok' }, quality: '4K' }
                : null
        );
        const { fixture, all } = create();
        expect(all('library-copy-quality')[0].textContent).toBe('4K');

        void fixture.componentInstance.checkAll();
        fixture.destroy();
        expect(signal.aborted).toBe(true);
    });

    it('closes when the parental lock comes back', () => {
        const { fixture } = create();
        expect(ref.close).not.toHaveBeenCalled();

        lockVersion.update((version) => version + 1);
        fixture.detectChanges();
        expect(ref.close).toHaveBeenCalledWith();
    });
});

import { ChangeDetectorRef, signal } from '@angular/core';
import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { EpgItemDescriptionComponent } from './epg-item-description.component';

describe('EpgItemDescriptionComponent', () => {
    let component: EpgItemDescriptionComponent;
    let fixture: ComponentFixture<EpgItemDescriptionComponent>;

    beforeEach(waitForAsync(() => {
        TestBed.configureTestingModule({
            imports: [EpgItemDescriptionComponent, TranslateModule.forRoot()],
            providers: [
                { provide: MatDialogRef, useValue: { close: jest.fn() } },
                {
                    provide: MAT_DIALOG_DATA,
                    useValue: {
                        start: '2026-04-05T11:30:00.000Z',
                        stop: '2026-04-05T12:30:00.000Z',
                        title: 'TV Show 1',
                        desc: 'Highly interesting show about pets',
                        category: 'Fun',
                    } as unknown as EpgProgram,
                },
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: signal(60) },
                },
            ],
        }).compileComponents();
    }));

    beforeEach(() => {
        fixture = TestBed.createComponent(EpgItemDescriptionComponent);
        component = fixture.componentInstance;
        component.epgProgram = TestBed.inject(MAT_DIALOG_DATA);
        fixture.detectChanges();
    });

    it('should create', () => {
        expect(component).toBeTruthy();
    });

    it('starts keyboard reading in the named scroll region rather than jumping to footer actions', () => {
        // The shell's header has no tabbable before the body, so Material's
        // first-tabbable autofocus lands on the named body region.
        const body = fixture.nativeElement.querySelector('.app-dialog__body');
        expect(body.getAttribute('tabindex')).toBe('0');
        expect(body.getAttribute('role')).toBe('region');
        expect(body.getAttribute('aria-label')).toBe('TV Show 1');
        const header = fixture.nativeElement.querySelector(
            '.app-dialog__header'
        );
        expect(header.querySelector('button, [tabindex]')).toBeNull();
    });

    it('should render epg details in the dialog', () => {
        fixture.detectChanges();
        const titleElement = fixture.debugElement.query(
            By.css('.app-dialog__title')
        );
        expect(titleElement.nativeElement.textContent.trim()).toContain(
            'TV Show 1'
        );

        const metaElement = fixture.debugElement.query(
            By.css('.epg-dialog__meta')
        );
        expect(metaElement.nativeElement.textContent).toContain('Fun');

        const descElement = fixture.debugElement.query(
            By.css('.epg-dialog__desc')
        );
        expect(descElement.nativeElement.textContent.trim()).toContain(
            'Highly interesting show about pets'
        );
    });

    it('offers archive URL copying only with explicit capability and explains credentials', () => {
        // The component is OnPush and dialog data is fixed once the dialog
        // opens, so the test marks the component's own view after mutating it.
        const componentView =
            fixture.debugElement.injector.get(ChangeDetectorRef);
        Object.assign(component.dialogData, { archiveUrlAvailable: true });
        componentView.markForCheck();
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                '[data-testid="copy-catchup-url"]'
            )
        ).toBeTruthy();
        expect(fixture.nativeElement.textContent).toContain(
            'EPG.PROGRAM_DIALOG.ARCHIVE_URL_NOTICE'
        );
        Object.assign(component.dialogData, { archiveUrlAvailable: false });
        componentView.markForCheck();
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector(
                '[data-testid="copy-catchup-url"]'
            )
        ).toBeNull();
    });

    it('applies the stored EPG display offset to the dialog timestamps', () => {
        const start = Date.parse('2026-04-05T11:30:00.000Z');
        const stop = Date.parse('2026-04-05T12:30:00.000Z');
        const offsetMinutes = 60;

        expect(component.startMs).toBe(start + offsetMinutes * 60_000);
        expect(component.stopMs).toBe(stop + offsetMinutes * 60_000);
    });

    it('keeps past/unavailable dialogs unchanged without DVR actions', () => {
        expect(
            fixture.nativeElement.querySelector('[data-testid="schedule-dvr"]')
        ).toBeNull();
        expect(
            fixture.nativeElement.querySelector('[data-testid="cancel-dvr"]')
        ).toBeNull();

        const componentView =
            fixture.debugElement.injector.get(ChangeDetectorRef);
        Object.assign(component.dialogData, { dvrScheduleAvailable: true });
        componentView.markForCheck();
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('[data-testid="schedule-dvr"]')
        ).toBeNull();
    });

    it('renders Schedule/Record and Cancel/Stop DVR buttons based on temporal and scheduled state', () => {
        const componentView =
            fixture.debugElement.injector.get(ChangeDetectorRef);
        const now = Date.now();

        // Future unscheduled -> Schedule recording
        component.startMs = now + 30 * 60_000;
        component.stopMs = now + 90 * 60_000;
        Object.assign(component.dialogData, {
            dvrScheduleAvailable: true,
            dvrScheduledRecordingId: null,
        });
        componentView.markForCheck();
        fixture.detectChanges();

        const scheduleBtn = fixture.nativeElement.querySelector(
            '[data-testid="schedule-dvr"]'
        ) as HTMLElement;
        expect(scheduleBtn).toBeTruthy();
        expect(scheduleBtn.textContent).toContain('fiber_manual_record');
        expect(scheduleBtn.textContent).toContain(
            'EPG.PROGRAM_DIALOG.SCHEDULE_RECORDING'
        );

        // Now unscheduled -> Record programme
        component.startMs = now - 10 * 60_000;
        component.stopMs = now + 50 * 60_000;
        componentView.markForCheck();
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('[data-testid="schedule-dvr"]')
                .textContent
        ).toContain('EPG.PROGRAM_DIALOG.RECORD_PROGRAMME');

        // Future scheduled -> Cancel scheduled recording
        component.startMs = now + 30 * 60_000;
        component.stopMs = now + 90 * 60_000;
        Object.assign(component.dialogData, {
            dvrScheduledRecordingId: 42,
            dvrIsRecording: false,
        });
        componentView.markForCheck();
        fixture.detectChanges();
        const cancelBtn = fixture.nativeElement.querySelector(
            '[data-testid="cancel-dvr"]'
        ) as HTMLElement;
        expect(cancelBtn).toBeTruthy();
        expect(cancelBtn.textContent).toContain('close');
        expect(cancelBtn.textContent).toContain(
            'EPG.PROGRAM_DIALOG.CANCEL_SCHEDULED_RECORDING'
        );

        // Active recording -> Stop recording
        Object.assign(component.dialogData, {
            dvrIsRecording: true,
        });
        componentView.markForCheck();
        fixture.detectChanges();
        const stopBtn = fixture.nativeElement.querySelector(
            '[data-testid="cancel-dvr"]'
        ) as HTMLElement;
        expect(stopBtn.textContent).toContain('stop_circle');
        expect(stopBtn.textContent).toContain(
            'EPG.PROGRAM_DIALOG.STOP_RECORDING'
        );
    });
});

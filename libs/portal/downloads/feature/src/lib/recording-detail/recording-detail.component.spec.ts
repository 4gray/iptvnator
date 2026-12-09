import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
    type RecordingItem,
    RecordingsService,
    SettingsStore,
} from '@iptvnator/services';
import { DialogService } from '@iptvnator/ui/components';
import { BehaviorSubject } from 'rxjs';
import { RecordingDetailComponent } from './recording-detail.component';

const TEST_TRANSLATIONS = {
    DOWNLOADS: {
        RECORDING_BADGE: 'Recording',
        STOP_RECORDING: 'Stop recording',
        CANCEL_SCHEDULE: 'Cancel schedule',
        REMOVE_FROM_MANAGER: 'Remove from manager',
        MORE_ACTIONS: 'More actions',
        REVEAL: 'Show in folder',
        STATUS: {
            INTERRUPTED: 'Interrupted',
            SCHEDULED: 'Scheduled',
        },
        OFFLINE_DETAIL: {
            BACK: 'Back',
            PLAY: 'Play',
        },
        RECORDING_DETAIL: {
            PROGRAMS: 'Recorded programs',
            RECORDED_FROM: 'Recorded from {{playlist}}',
            SCHEDULED_FOR: 'Scheduled for {{time}}',
            MISSING_BODY: 'File missing',
            FAILED_BODY: 'Recording failed',
        },
    },
};

function createRecording(overrides: Partial<RecordingItem> = {}): RecordingItem {
    return {
        id: 42,
        status: 'completed',
        filePath: '/recordings/sample.ts',
        channelName: 'Channel One',
        playlistName: 'Alpha Source',
        startedAt: '2026-08-15T20:00:00',
        endedAt: '2026-08-15T21:00:00',
        fileAvailability: 'available',
        ...overrides,
    };
}

describe('RecordingDetailComponent', () => {
    let fixture: ComponentFixture<RecordingDetailComponent>;
    let recordingsSignal: ReturnType<typeof signal<RecordingItem[]>>;
    let stopRecording: jest.Mock;
    let playFile: jest.Mock;
    let revealFile: jest.Mock;
    let router: { getCurrentNavigation: jest.Mock; navigateByUrl: jest.Mock };

    beforeEach(async () => {
        recordingsSignal = signal<RecordingItem[]>([]);
        stopRecording = jest.fn().mockResolvedValue({ success: true });
        playFile = jest.fn().mockResolvedValue({ success: true });
        revealFile = jest.fn().mockResolvedValue({ success: true });
        router = {
            getCurrentNavigation: jest.fn(() => null),
            navigateByUrl: jest.fn().mockResolvedValue(true),
        };
        const paramMap$ = new BehaviorSubject(
            convertToParamMap({ recordingId: '42' })
        );

        await TestBed.configureTestingModule({
            imports: [
                RecordingDetailComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        paramMap: paramMap$.asObservable(),
                        snapshot: { params: { recordingId: '42' } },
                    },
                },
                { provide: Router, useValue: router },
                {
                    provide: RecordingsService,
                    useValue: {
                        recordings: recordingsSignal,
                        hasLoadedRecordings: signal(true),
                        hasAuthoritativeRecordingList: signal(true),
                        isLoadingRecordings: signal(false),
                        loadRecordings: jest.fn().mockResolvedValue(undefined),
                        stopRecording,
                        removeRecording: jest
                            .fn()
                            .mockResolvedValue({ success: true }),
                        playFile,
                        revealFile,
                    },
                },
                {
                    provide: SettingsStore,
                    useValue: { resolvedEpgOffsetMinutes: () => 0 },
                },
                {
                    provide: DialogService,
                    useValue: { openConfirmDialog: jest.fn() },
                },
            ],
        }).compileComponents();

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', TEST_TRANSLATIONS);
        translate.use('en');
        fixture = TestBed.createComponent(RecordingDetailComponent);
    });

    it('renders scheduled status, time window, and cancel button without Play or Show in folder', () => {
        recordingsSignal.set([
            createRecording({
                id: 42,
                status: 'scheduled',
                filePath: '',
                endedAt: undefined,
                fileAvailability: 'not-applicable',
                programTitle: 'Future Broadcast',
                programDescription: 'Scheduled documentary episode',
                scheduledStart: '2026-08-18T19:00:00',
                scheduledStop: '2026-08-18T20:30:00',
                startedAt: '2026-08-18T19:00:00',
            }),
        ]);
        fixture.detectChanges();

        const root = fixture.nativeElement as HTMLElement;
        expect(
            root.querySelector('[data-testid="recording-scheduled-badge"]')
                ?.textContent
        ).toContain('Scheduled');
        const scheduledTime = root.querySelector(
            '[data-testid="recording-scheduled-time"]'
        )?.textContent;
        expect(scheduledTime).toContain('Scheduled for');
        expect(scheduledTime).toContain('19:00');
        expect(scheduledTime).toContain('20:30');
        expect(root.querySelector('.recording-detail__path')).toBeNull();
        expect(root.querySelector('[data-testid="recording-play"]')).toBeNull();
        expect(
            root.querySelector('[data-testid="recording-reveal"]')
        ).toBeNull();

        const cancelBtn = root.querySelector<HTMLButtonElement>(
            '[data-testid="recording-cancel-schedule"]'
        );
        expect(cancelBtn).not.toBeNull();
        expect(cancelBtn?.textContent).toContain('Cancel schedule');
        cancelBtn?.click();
        expect(stopRecording).toHaveBeenCalledWith(42);
    });

    it('renders Play and Show in folder for completed recordings', () => {
        recordingsSignal.set([createRecording({ id: 42 })]);
        fixture.detectChanges();

        const root = fixture.nativeElement as HTMLElement;
        expect(
            root.querySelector('[data-testid="recording-scheduled-badge"]')
        ).toBeNull();
        expect(
            root.querySelector('[data-testid="recording-play"]')
        ).not.toBeNull();
        expect(
            root.querySelector('[data-testid="recording-reveal"]')
        ).not.toBeNull();
        expect(
            root.querySelector('[data-testid="recording-cancel-schedule"]')
        ).toBeNull();
    });
});

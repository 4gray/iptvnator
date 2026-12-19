import { NgTemplateOutlet } from '@angular/common';
import { Component, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { EpgProgram, EpgViewMode } from '@iptvnator/shared/interfaces';
import type { EpgProgramActivationEvent } from '../epg-program-activation-event';
import { EpgTimelineSummary } from '../epg-timeline/epg-summary.util';
import { LiveEpgPanelComponent } from './live-epg-panel.component';

/** Both views share one contract; the stub mirrors it and keeps the slot. */
@Component({
    selector: 'app-epg-timeline, app-epg-list-view',
    template: '<ng-content select="[epgToolbarAction]" />',
})
class StubEpgViewComponent {
    readonly programs = input<EpgProgram[]>([]);
    readonly channelName = input('');
    readonly channelLogo = input('');
    readonly sourceLabel = input('');
    readonly archivePlaybackAvailable = input(false);
    readonly archiveNoticeKey = input('');
    readonly archiveDownloadAvailable = input(false);
    readonly archiveContextKey = input<string | null>(null);
    readonly archiveDays = input(0);
    readonly activeProgram = input<EpgProgram | null>(null);
    readonly isLivePlayback = input(true);
    readonly loading = input(false);
    readonly emptyReason = input('none');
    readonly selectedDate = input<string | null>(null);
    readonly collapsed = input(false);
    readonly summary = input<EpgTimelineSummary | null>(null);
    readonly summaryLabelKey = input('EPG.CURRENT_PROGRAM');
    readonly offsetMinutes = input(0);
    readonly guideAvailable = input(false);
    readonly programActivated = output<EpgProgramActivationEvent>();
    readonly returnToLive = output<void>();
    readonly selectedDateChange = output<string>();
    readonly openEpgSettings = output<void>();
    readonly retry = output<void>();
    readonly collapsedChange = output<boolean>();
    readonly openGuide = output<void>();
}

const PROGRAM: EpgProgram = {
    start: '2026-12-18T10:00:00Z',
    stop: '2026-12-18T11:00:00Z',
    channel: 'ch',
    title: 'Morning news',
    desc: null,
    category: null,
};

@Component({
    imports: [LiveEpgPanelComponent],
    template: `
        <app-live-epg-panel
            [viewMode]="viewMode()"
            [programs]="programs"
            [channelName]="'Channel 1'"
            [sourceLabel]="'Xtream'"
            [archiveDays]="3"
            [loading]="true"
            [emptyReason]="'provider-no-epg'"
            [selectedDate]="'2026-12-18'"
            [collapsed]="true"
            [summary]="{ title: 'Morning news' }"
            [summaryLabelKey]="'EPG.ARCHIVE_PLAYBACK'"
            [offsetMinutes]="60"
            [guideAvailable]="true"
            (programActivated)="events.push('programActivated')"
            (returnToLive)="events.push('returnToLive')"
            (selectedDateChange)="events.push('date:' + $event)"
            (openEpgSettings)="events.push('openEpgSettings')"
            (retry)="events.push('retry')"
            (collapsedChange)="events.push('collapsed:' + $event)"
            (openGuide)="events.push('openGuide')"
        >
            <button epgToolbarAction class="toolbar-chip">Open</button>
        </app-live-epg-panel>
    `,
})
class HostComponent {
    readonly viewMode = signal<EpgViewMode>('timeline');
    readonly programs = [PROGRAM];
    readonly events: string[] = [];
}

describe('LiveEpgPanelComponent', () => {
    let fixture: ComponentFixture<HostComponent>;

    beforeEach(() => {
        TestBed.overrideComponent(LiveEpgPanelComponent, {
            set: { imports: [NgTemplateOutlet, StubEpgViewComponent] },
        });
        fixture = TestBed.createComponent(HostComponent);
        fixture.detectChanges();
    });

    function view(): StubEpgViewComponent {
        return fixture.debugElement.query(By.directive(StubEpgViewComponent))
            .componentInstance as StubEpgViewComponent;
    }

    it('renders the timeline unless the settings chose the list', () => {
        const root: HTMLElement = fixture.nativeElement;
        expect(root.querySelector('app-epg-timeline')).not.toBeNull();
        expect(root.querySelector('app-epg-list-view')).toBeNull();

        fixture.componentInstance.viewMode.set('list');
        fixture.detectChanges();

        expect(root.querySelector('app-epg-list-view')).not.toBeNull();
        expect(root.querySelector('app-epg-timeline')).toBeNull();
    });

    it.each<EpgViewMode>(['timeline', 'list'])(
        'passes every input through to the %s view',
        (mode) => {
            fixture.componentInstance.viewMode.set(mode);
            fixture.detectChanges();

            const active = view();
            expect(active.programs()).toEqual([PROGRAM]);
            expect(active.channelName()).toBe('Channel 1');
            expect(active.sourceLabel()).toBe('Xtream');
            expect(active.archiveDays()).toBe(3);
            expect(active.loading()).toBe(true);
            expect(active.emptyReason()).toBe('provider-no-epg');
            expect(active.selectedDate()).toBe('2026-12-18');
            expect(active.collapsed()).toBe(true);
            expect(active.summary()).toEqual({ title: 'Morning news' });
            expect(active.summaryLabelKey()).toBe('EPG.ARCHIVE_PLAYBACK');
            expect(active.offsetMinutes()).toBe(60);
            expect(active.guideAvailable()).toBe(true);
            // Inputs the host left out keep the views' own defaults.
            expect(active.channelLogo()).toBe('');
            expect(active.archivePlaybackAvailable()).toBe(false);
            expect(active.archiveNoticeKey()).toBe(
                'EPG.TIMELINE.SCHEDULE_ONLY_NOTICE'
            );
            expect(active.archiveDownloadAvailable()).toBe(false);
            expect(active.archiveContextKey()).toBeNull();
            expect(active.activeProgram()).toBeNull();
            expect(active.isLivePlayback()).toBe(true);
        }
    );

    it.each<EpgViewMode>(['timeline', 'list'])(
        're-emits every output of the %s view',
        (mode) => {
            fixture.componentInstance.viewMode.set(mode);
            fixture.detectChanges();

            const active = view();
            active.programActivated.emit({
                program: PROGRAM,
                type: 'live',
            } as EpgProgramActivationEvent);
            active.returnToLive.emit();
            active.selectedDateChange.emit('2026-12-19');
            active.openEpgSettings.emit();
            active.retry.emit();
            active.collapsedChange.emit(false);
            active.openGuide.emit();

            expect(fixture.componentInstance.events).toEqual([
                'programActivated',
                'returnToLive',
                'date:2026-12-19',
                'openEpgSettings',
                'retry',
                'collapsed:false',
                'openGuide',
            ]);
        }
    );

    it('keeps the host toolbar action in whichever view is active', () => {
        const root: HTMLElement = fixture.nativeElement;
        expect(
            root.querySelector('app-epg-timeline .toolbar-chip')
        ).not.toBeNull();

        fixture.componentInstance.viewMode.set('list');
        fixture.detectChanges();

        expect(
            root.querySelector('app-epg-list-view .toolbar-chip')
        ).not.toBeNull();
        expect(root.querySelectorAll('.toolbar-chip')).toHaveLength(1);
    });
});

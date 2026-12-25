import { DestroyRef, inject, Injectable } from '@angular/core';
import type {
    SportsGuideResponse,
    SportsSelection,
    SportsViewMemory,
} from '@iptvnator/shared/interfaces';
import { SportsGuideService } from './sports-guide.service';

/** A day or two, each with and without filters. */
const MAX_ANSWERS = 6;

/** `localStorage['iptvnator.sportsInstantReturn'] = 'off'`: start afresh. */
const KILL_SWITCH = 'iptvnator.sportsInstantReturn';

/** What the user had picked in the toolbar. */
export interface SportsVisit {
    day: number;
    playlistId: string;
    selection: SportsSelection;
}

/**
 * What the Sports screen showed when the user left it, kept in memory for
 * this session: coming back from a channel shows the same list at once
 * while the worker is asked again. Nothing here is written to disk.
 *
 * An answer names the user's channels, so it is given back only while the
 * parental lock, the lab, the guide switch and the time correction are what
 * they were when it arrived, and never across a profile switch.
 */
@Injectable({ providedIn: 'root' })
export class SportsVisitMemory {
    private readonly sports = inject(SportsGuideService);
    private visit: (SportsVisit & { today: string }) | null = null;
    /** The latest answers by question, the newest last. */
    private readonly answers = new Map<
        string,
        { stamp: string; guide: SportsGuideResponse; filtered: boolean }
    >();
    private filters: { stamp: string; view: SportsViewMemory } | null = null;

    constructor() {
        if (typeof window === 'undefined') return;
        const forget = () => this.forget();
        window.addEventListener('iptvnator-profile-switched', forget);
        inject(DestroyRef).onDestroy(() =>
            window.removeEventListener('iptvnator-profile-switched', forget)
        );
    }

    /** The toolbar choice of the same calendar day, else nothing. */
    visitOn(today: string): SportsVisit | null {
        if (this.visit?.today !== today || !this.enabled()) return null;
        return this.visit;
    }

    saveVisit(today: string, visit: SportsVisit): void {
        this.visit = { today, ...visit };
    }

    /** The last answer to exactly this question, if it may still be shown. */
    recall(key: string): SportsGuideResponse | null {
        if (!this.enabled()) return null;
        const answer = this.answers.get(key);
        return answer?.stamp === this.stamp() ? answer.guide : null;
    }

    /**
     * A visit starts with the question without filters, so filtered answers
     * make room first: a few searches must not push that one out.
     */
    remember(key: string, guide: SportsGuideResponse, filtered = false): void {
        this.answers.delete(key);
        this.answers.set(key, { stamp: this.stamp(), guide, filtered });
        if (this.answers.size <= MAX_ANSWERS) return;
        const keys = [...this.answers.keys()];
        const oldest = keys.find((old) => this.answers.get(old)?.filtered);
        this.answers.delete(oldest ?? keys[0]);
    }

    /**
     * The view's own filters, selection and scroll position. The view reads
     * the object once and keeps writing to it.
     */
    view(): SportsViewMemory {
        const stamp = this.stamp();
        if (this.filters?.stamp !== stamp || !this.enabled()) {
            this.filters = {
                stamp,
                view: {
                    sport: '',
                    league: '',
                    air: '',
                    mineOnly: false,
                    opened: [],
                    details: false,
                    selectedId: null,
                    scrollTop: 0,
                },
            };
        }
        return this.filters.view;
    }

    forget(): void {
        this.visit = null;
        this.answers.clear();
        this.filters = null;
    }

    private enabled(): boolean {
        try {
            return localStorage.getItem(KILL_SWITCH) !== 'off';
        } catch {
            return true;
        }
    }

    private stamp(): string {
        return JSON.stringify([
            this.sports.lockVersion(),
            this.sports.labEnabled(),
            this.sports.epgEnabled(),
            this.sports.offsetMinutes(),
        ]);
    }
}

import type { EpgProgram } from '@iptvnator/shared/interfaces';

export const TIMELINE_MINUTE_MS = 60_000;

export type TimelineWhen = 'past' | 'now' | 'future';

export interface TimelineBlock {
    readonly program: EpgProgram;
    readonly key: string;
    readonly startMs: number;
    readonly stopMs: number;
    readonly when: TimelineWhen;
    /** Offset in minutes from the axis start. */
    readonly offsetMin: number;
    /** Duration in minutes. */
    readonly durationMin: number;
}

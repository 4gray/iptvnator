import type {
    EpgProgressDetails,
    EpgProgressStats,
} from './epg-worker.service';
import type { EpgImportSlot } from './epg-fetch-queue';

export interface EpgProgressMessage {
    type: string;
    canPrepareNext?: boolean;
    committedPrograms?: number;
    stats?: EpgProgressStats;
}

/** Each worker retains its own progress and watchdog during concurrent staging. */
export function createEpgProgressTracker(
    slot: EpgImportSlot,
    rearm: () => void,
    emit: (stats: EpgProgressStats, details: EpgProgressDetails) => void
) {
    let last = { totalChannels: 0, totalPrograms: 0 };
    let committed = 0;
    let saving: EpgProgressStats | undefined;
    return (message: EpgProgressMessage) => {
        const { stats, committedPrograms } = message;
        switch (message.type) {
            case 'EPG_MIGRATION_PROGRESS':
                rearm();
                break;
            case 'EPG_PROGRESS':
                if (!stats) return;
                if (
                    stats.totalChannels > last.totalChannels ||
                    stats.totalPrograms > last.totalPrograms
                ) {
                    last = {
                        totalChannels: Math.max(
                            last.totalChannels,
                            stats.totalChannels
                        ),
                        totalPrograms: Math.max(
                            last.totalPrograms,
                            stats.totalPrograms
                        ),
                    };
                    rearm();
                }
                emit(stats, { phase: 'parsing' });
                break;
            case 'EPG_COMMIT_START':
                saving = stats ?? last;
                rearm();
                emit(saving, {
                    phase: 'saving',
                    ...(saving.totalPrograms >= 10_000
                        ? { committedPrograms: 0 }
                        : {}),
                });
                if (message.canPrepareNext) slot.allowPreparation();
                break;
            case 'EPG_COMMIT_PROGRESS':
                if (
                    typeof committedPrograms === 'number' &&
                    committedPrograms > committed
                ) {
                    saving = stats ?? saving ?? last;
                    committed = committedPrograms;
                    rearm();
                    emit(saving, { phase: 'saving', committedPrograms });
                }
                break;
        }
    };
}

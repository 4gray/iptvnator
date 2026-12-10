import { marketingHash } from './marketing-live-fixtures';

export interface SyntheticEpgTemplate {
    title: string;
    category: string;
    durations: readonly number[];
}

export interface SyntheticEpgProgramme {
    id: string;
    title: string;
    category: string;
    start: number;
    stop: number;
}

/** Invented shows and teams; durations are in minutes. */
export const SYNTHETIC_EPG_TEMPLATES: readonly SyntheticEpgTemplate[] = [
    { title: 'News in Brief', category: 'News', durations: [10, 15, 20] },
    { title: 'City Desk', category: 'News', durations: [25, 40, 55] },
    { title: 'Ocean Notes', category: 'Documentary', durations: [45, 60, 75] },
    { title: 'The Lantern Road', category: 'Movie', durations: [90, 105, 120] },
    { title: 'Tiny Explorers', category: 'Kids', durations: [15, 20, 25] },
    {
        title: 'Kitchen Stories',
        category: 'Entertainment',
        durations: [35, 50, 60],
    },
    { title: 'Harbour Watch', category: 'Series', durations: [40, 45, 55] },
    {
        title: 'Football: Vale Rovers vs Port United',
        category: 'Sports',
        durations: [105, 120],
    },
    {
        title: 'American Football: Ridge Foxes vs Bay Comets',
        category: 'Sports',
        durations: [180, 195, 210],
    },
    {
        title: 'Ice Hockey: Frost Owls vs Lake Sparks',
        category: 'Sports',
        durations: [135, 150, 165],
    },
];

const DAY = 86_400;

/**
 * A stable UTC-day seed and channel phase make overlapping requests agree.
 * Return whole programmes intersecting [from, to), including midnight crossings.
 * No global Faker/Math.random state: request order cannot change a schedule.
 */
export function generateSyntheticEpg(
    channel: string,
    from: number,
    to: number,
    templates: readonly SyntheticEpgTemplate[] = SYNTHETIC_EPG_TEMPLATES
): SyntheticEpgProgramme[] {
    if (
        !Number.isFinite(from) ||
        !Number.isFinite(to) ||
        to <= from ||
        !templates.length
    ) {
        return [];
    }
    if (
        templates.some(
            (item) =>
                !item.durations.length ||
                item.durations.some(
                    (value) => !Number.isFinite(value) || value <= 0
                )
        )
    ) {
        throw new Error(
            'Synthetic EPG durations must be positive finite minutes'
        );
    }
    const phase = (marketingHash(channel) % 12) * 5 * 60;
    const firstDay = Math.floor((from - phase) / DAY);
    const programmes: SyntheticEpgProgramme[] = [];
    for (let day = firstDay; day * DAY + phase < to; day++) {
        let state = marketingHash(`${channel}:${day}`);
        const random = () => {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            return state / 0x1_0000_0000;
        };
        const end = (day + 1) * DAY + phase;
        let start = day * DAY + phase;
        while (start < end) {
            const template = templates[Math.floor(random() * templates.length)];
            const duration =
                template.durations[
                    Math.floor(random() * template.durations.length)
                ] * 60;
            // Avoid a tiny sliver at the day seam; neighbouring days still join.
            let stop = Math.min(start + duration, end);
            if (end - stop < 10 * 60) stop = end;
            if (stop > from && start < to) {
                programmes.push({
                    id: `${channel}-${start}`,
                    title: template.title,
                    category: template.category,
                    start,
                    stop,
                });
            }
            start = stop;
        }
    }
    return programmes;
}

import { marketingHash } from './marketing-live-fixtures';

export interface SyntheticEpgTemplate {
    title: string;
    category: string;
    durations: readonly number[];
    /** A programme without a slot can run throughout the broadcast day. */
    daypart?: 'morning' | 'daytime' | 'evening' | 'overnight';
}

export interface SyntheticEpgProgramme {
    id: string;
    title: string;
    category: string;
    start: number;
    stop: number;
}

/** Invented shows and teams; durations are in minutes. */
const SYNTHETIC_EPG_TEMPLATES: readonly SyntheticEpgTemplate[] = [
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
const HOUR = 3600;

/** A station starts its day just after 05:00 UTC. Each block opens with a
 * featured show. The other shows rotate without repeating the last three. */
function stationBlocks(templates: readonly SyntheticEpgTemplate[]) {
    if (!templates.some((item) => item.daypart)) return undefined;
    return (
        [
            ['morning', 6],
            ['daytime', 12],
            ['evening', 17],
            ['overnight', 24],
        ] as const
    ).map(([slot, until]) => {
        const features = templates.filter((item) => item.daypart === slot);
        const rotation = templates.filter(
            (item) => !item.daypart || item.daypart === slot
        );
        const shows = rotation.length ? rotation : templates;
        return {
            end: until * HOUR,
            opening: features.length ? features : shows,
            shows,
        };
    });
}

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
    const blocks = stationBlocks(templates);
    // Keep unslotted fixtures on their original UTC clock and seeded sequence.
    const phase =
        (marketingHash(channel) % 12) * 5 * 60 + (blocks ? 5 * HOUR : 0);
    const firstDay = Math.floor((from - phase) / DAY);
    const programmes: SyntheticEpgProgramme[] = [];
    for (let day = firstDay; day * DAY + phase < to; day++) {
        // Mix in the channel after the day for the slot opener. Consecutive
        // dates at the end of the seed would repeat the first draw for weeks.
        let state = marketingHash(
            blocks ? `${day}:${channel}` : `${channel}:${day}`
        );
        const random = () => {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            return state / 0x1_0000_0000;
        };
        const dayStart = day * DAY + phase;
        const end = dayStart + DAY;
        const recent: SyntheticEpgTemplate[] = [];
        let lastBlockEnd = 0;
        let start = dayStart;
        while (start < end) {
            let choices = templates;
            if (blocks) {
                // A long game can cross into the next slot. Never cut it at a slot change.
                const block = blocks.find(
                    (item) => start - dayStart < item.end
                );
                if (!block)
                    throw new Error('Unscheduled hour in the broadcast day');
                const pool =
                    block.end === lastBlockEnd ? block.shows : block.opening;
                const fresh = pool.filter((item) => !recent.includes(item));
                choices = fresh.length ? fresh : pool;
                lastBlockEnd = block.end;
            }
            const template = choices[Math.floor(random() * choices.length)];
            if (blocks) {
                recent.push(template);
                if (recent.length > 3) recent.shift();
            }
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

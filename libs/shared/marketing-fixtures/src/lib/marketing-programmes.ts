import { MARKETING_MOVIES } from './marketing-movies';
import { MARKETING_SERIES } from './marketing-series';

const titles = new Map(
    [...MARKETING_MOVIES, ...MARKETING_SERIES].map((item) => [item.name, item])
);

/** Use the same synopsis when a catalog title appears on the schedule. */
export function marketingProgramme(title: string, station: string) {
    const item = titles.get(title);
    return {
        description:
            item?.description ??
            `${title} on ${station}, part of the fictional IPTVnator demo schedule.`,
        poster: item ? `/assets/marketing/poster/${item.slug}.webp` : undefined,
    };
}

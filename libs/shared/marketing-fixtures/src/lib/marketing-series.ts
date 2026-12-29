import type { MarketingMovieFixture } from './shared-marketing-fixtures';

export type MarketingSeriesFixture = Omit<
    MarketingMovieFixture,
    'categoryKey'
> & {
    categoryKey: 'urban-drama' | 'family-adventure';
};

export const MARKETING_SERIES: readonly MarketingSeriesFixture[] = [
    {
        categoryKey: 'urban-drama',
        name: 'Skyline Sentinels',
        slug: 'skyline-sentinels',
        description:
            'Above the waking streets of Meridian City, a night maintenance crew keeps the rooftops, railways and river bridges connected. When a forgotten relay begins transmitting again, their routine repairs uncover a story the city has quietly built over. Each dawn brings a new fault, an old promise and another reason to trust the people beside them.',
        director: 'Ari Vale',
        actors: 'Mara Sol, Theo Quill, Juno Pike, Ren Sato',
        genre: 'Urban Ensemble Drama',
        rating: 8.5,
        tagline: 'The city looks up.',
        year: 2025,
    },
    {
        categoryKey: 'urban-drama',
        name: 'The Aegis Club',
        slug: 'the-aegis-club',
        description:
            'Four retired public servants reopen their neighborhood social club, expecting quiet chess games and familiar stories. Instead, a young apprentice and a street full of small emergencies turn their evenings into an unexpected second act. Between the last round and the first bus home, they discover that being needed never really gets old.',
        director: 'Selene Park',
        actors: 'Iris Vale, Bram Cole, Lina Storm, Mateo Rinn',
        genre: 'Workplace Dramedy',
        rating: 8.1,
        tagline: 'Legacy is a living room.',
        year: 2024,
    },
    {
        categoryKey: 'family-adventure',
        name: 'Starfall Academy',
        slug: 'starfall-academy',
        description:
            'Cadets with unruly science experiments learn rescue work on a school ship near the asteroid belt.',
        director: 'Vera Lin',
        actors: 'Kai Mercer, Nova Bell, Cora Vale, Pax Arden',
        genre: 'Animated Space School',
        rating: 8.8,
        tagline: 'Homework can save a planet.',
        year: 2026,
    },
    {
        categoryKey: 'urban-drama',
        name: 'Tomorrow Bureau',
        slug: 'tomorrow-bureau',
        description:
            'Analysts with one-day foresight prevent disasters while trying not to rewrite their own lives.',
        director: 'Noah Kade',
        actors: 'Lena Voss, Theo Quill, Mira Stone, Rafi North',
        genre: 'Science Fiction, Thriller',
        rating: 8.2,
        tagline: 'The future files first.',
        year: 2025,
    },
    {
        categoryKey: 'urban-drama',
        name: 'Alley Mask',
        slug: 'alley-mask',
        description:
            'A bike courier investigates strange coded signals appearing in the city alleys.',
        director: 'Mira Stone',
        actors: 'Nico Reed, Anika Fern, Iris Vale, Mateo Rinn',
        genre: 'Street Noir Mystery',
        rating: 7.9,
        tagline: 'Every shortcut has a secret.',
        year: 2023,
    },
    {
        categoryKey: 'urban-drama',
        name: 'Neon Sparrow',
        slug: 'neon-sparrow',
        description:
            'A rooftop messenger follows glowing clues that only appear after midnight rain.',
        director: 'Rafi North',
        actors: 'Elle Fenn, Bram Cole, Cora Vale, Juno Pike',
        genre: 'Cyberpunk Mystery',
        rating: 7.8,
        tagline: 'Small wings, bright city.',
        year: 2024,
    },
    {
        categoryKey: 'family-adventure',
        name: 'Cape Makers',
        slug: 'cape-makers',
        description:
            'A fictional behind-the-scenes series about the tailors, engineers, and artists who design stage gear.',
        director: 'Juno Pike',
        actors: 'Mara Sol, Tessa Moon, Pax Arden, Ren Sato',
        genre: 'Mockumentary, Design',
        rating: 8.4,
        tagline: 'Every symbol is handmade.',
        year: 2024,
    },
    {
        categoryKey: 'urban-drama',
        name: 'Citizens of the Beacon',
        slug: 'citizens-of-the-beacon',
        description:
            'Ordinary residents tell the stories behind a citywide rescue network built after the first beacon lit.',
        director: 'Noah Kade',
        actors: 'Milo Grey, Nova Bell, Lena Voss, Rafi North',
        genre: 'Mockumentary, Human Interest',
        rating: 8.0,
        tagline: 'A city can be a hero too.',
        year: 2022,
    },
    {
        categoryKey: 'family-adventure',
        name: 'Bubble Street Workshop',
        slug: 'bubble-street-workshop',
        description:
            'Neighbors build simple inventions from circles, paper, and string in a cheerful street workshop.',
        director: 'Iris Vale',
        actors: 'Anika Fern, Milo Grey, Pax Arden, Elle Fenn',
        genre: 'Flat Kids Craft Cartoon',
        rating: 7.9,
        tagline: 'Round ideas roll further.',
        year: 2026,
    },
    {
        categoryKey: 'family-adventure',
        name: 'Flatland Detectives',
        slug: 'flatland-detectives',
        description:
            'Two geometric detectives solve gentle neighborhood mysteries using maps, shadows, and shape clues.',
        director: 'Mira Stone',
        actors: 'Nico Reed, Cora Vale, Juno Pike, Bram Cole',
        genre: 'Geometric Mystery Comedy',
        rating: 7.7,
        tagline: 'Every clue has a shape.',
        year: 2025,
    },
    {
        categoryKey: 'family-adventure',
        name: 'Color Orchard',
        slug: 'color-orchard',
        description:
            'A preschool orchard changes color each morning while tiny caretakers learn seasons, sharing, and sound.',
        director: 'Selene Park',
        actors: 'Milo Grey, Nova Bell, Tessa Moon, Elle Fenn',
        genre: 'Preschool Nature Cartoon',
        rating: 8.1,
        tagline: 'Pick a color, grow a song.',
        year: 2024,
    },
    {
        categoryKey: 'family-adventure',
        name: 'Museum of Little Robots',
        slug: 'museum-of-little-robots',
        description:
            'Small helpful robots wake up after closing time to arrange exhibits in a quiet retro-future museum.',
        director: 'Vera Lin',
        actors: 'Kai Mercer, Lina Storm, Ren Sato, Nova Bell',
        genre: 'Flat Retro-Future Cartoon',
        rating: 8.0,
        tagline: 'Tiny gears, big curiosity.',
        year: 2025,
    },
];

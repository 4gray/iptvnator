import type { MarketingLiveChannelFixture } from './marketing-live-fixtures';
import type { SyntheticEpgTemplate } from './synthetic-epg';

type Show = string | [title: string, minutes: number[]];
type Pair = [Show, Show];
type Station = [
    name: string,
    morning: Pair,
    daytime: Pair,
    evening: Pair,
    overnight: Pair,
    rotation: [Show, Show, Show],
];

/** Two headliners per time slot, plus shorter programmes that can air all day. */
export function stations(
    categoryKey: MarketingLiveChannelFixture['categoryKey'],
    category: string,
    rows: Station[]
): MarketingLiveChannelFixture[] {
    function show(
        item: Show,
        minutes: number[],
        daypart?: SyntheticEpgTemplate['daypart']
    ): SyntheticEpgTemplate {
        const [title, durations] =
            typeof item === 'string' ? [item, minutes] : item;
        return { title, durations, category, daypart };
    }
    const feature =
        category === 'Movie' || category === 'Sports'
            ? [90, 105, 120]
            : category === 'Kids'
              ? [30, 45, 50]
              : [55, 60, 75];
    return rows.map(
        ([name, morning, daytime, evening, overnight, rotation]) => ({
            categoryKey,
            name,
            epgProgrammes: [
                ...morning.map((title) => show(title, [20, 30, 45], 'morning')),
                ...daytime.map((title) => show(title, [35, 45, 60], 'daytime')),
                ...evening.map((title) => show(title, feature, 'evening')),
                ...overnight.map((title) =>
                    show(title, [60, 75, 90], 'overnight')
                ),
                show(rotation[0], [10, 15, 20]),
                show(rotation[1], [25, 30, 45]),
                show(rotation[2], [40, 50, 60]),
            ],
        })
    );
}

// The order of these eight stations is part of the saved demo profiles.
export const ORIGINAL_STATIONS = [
    ...stations('newsroom', 'News', [
        [
            'Aurora News',
            ['Morning Briefing', 'Six O’Clock Commute'],
            ['Midday Assembly', 'Inside the Ferry Strike'],
            ['The Evening Ledger', 'The Mayor Takes Questions'],
            ['Overnight Dispatch', 'Last Trams to Alder Square'],
            ['City Desk', 'Global Window', 'Aurora Investigates'],
        ],
        [
            'Civic One',
            ['A Seat at Breakfast', 'The Civic Wake-Up'],
            ['Letters to the Council', 'The Rent Debate'],
            ['Town Hall Live', 'Budget Night in Holmbrook'],
            ['After the Vote', 'Chamber Rewind'],
            ['Civic Briefs', 'Policy Today', 'Open Forum'],
        ],
    ]),
    ...stations('sports', 'Sports', [
        [
            'Fieldside Sports',
            ['Training Ground', 'Early Kickoff Club'],
            ['The Academy XI', 'Pitches of the North'],
            [
                ['Football: Vale Rovers vs Port United', [105, 120]],
                [
                    'American Football: Ridge Foxes vs Bay Comets',
                    [180, 195, 210],
                ],
            ],
            ['After the Floodlights', 'The Season at Red Mill Park'],
            ['Final Whistle', 'Boot Room Tactics', 'The Loan Squad'],
        ],
        [
            'Motion Arena',
            ['Rinkside Breakfast', 'First Serve Today'],
            ['Court Vision', 'The Mountain Trials'],
            [
                ['Ice Hockey: Frost Owls vs Lake Sparks', [135, 150, 165]],
                'Trackside',
            ],
            ['Night Highlights', 'Lake Arena Classics'],
            ['Scoreboard Sprint', 'Turn Three', 'Inside the Penalty Box'],
        ],
    ]),
    ...stations('family', 'Kids', [
        [
            'Horizon Kids',
            ['Wake Up, Pip!', 'Rocket Workshop'],
            ['Telescope Treehouse', 'Jam Jar Submarine'],
            ['Story Lantern', 'A Bed for the Moon'],
            ['The Dream Balloon', 'Goodnight, Little Meteor'],
            ['Tiny Explorers', 'Nell and the Clockwork Bear', 'Cloud Race'],
        ],
    ]),
    ...stations('family', 'Entertainment', [
        [
            'Kitchen Lab',
            ['Breakfast Builders', 'The Waffle Bench'],
            ['Pantry Picnic', 'Six Soups for Spring'],
            ['Family Table', 'Dinner in One Skillet'],
            ['The Bakery Night Shift', 'After Hours at the Diner'],
            ['Spice Jar Quiz', 'Sweet Science', 'Meet the Growers'],
        ],
    ]),
    ...stations('culture', 'Documentary', [
        [
            'Atlas Docs',
            ['Reefs at Dawn', 'The Old Port Awakens'],
            ['Ocean Notes', 'Museum Hour'],
            ['Wide Angle', 'The Vanished River Fleet'],
            ['Counting Shooting Stars', 'The Underwater Observatory'],
            ['Fossil File', 'Beneath the Pier', 'Secrets of an Ice Core'],
        ],
    ]),
    ...stations('culture', 'Music', [
        [
            'Night Music',
            ['Sunrise Serenade', 'Café at the Piano'],
            ['Cellos on the Lawn', 'Studio Session'],
            ['The Moonlit Ballroom', 'Headliners at River Hall'],
            ['Late Set', 'Ambient City'],
            ['Hidden B-Sides', 'Session Tapes', 'The Analog Hour'],
        ],
    ]),
];

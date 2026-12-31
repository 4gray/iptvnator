/** The title keys follow broadcast order within a season. */
export type SeriesStories = Record<
    string,
    {
        overview: string;
        episodes: Record<string, string>;
    }[]
>;

export const URBAN_STORIES: SeriesStories = {
    'The Aegis Club': [
        {
            overview:
                'The members reopen a dusty social club and discover how many neighbors still have a key.',
            episodes: {
                'The Spare Key':
                    'A locksmith arrives to open doors that twelve residents can already unlock.',
                'Eight Chairs':
                    'An extra table at chess night leaves the bingo players standing.',
                'Side Entrance':
                    'A retired planner persuades the team to build an accessible entrance.',
                'Lost Property':
                    'The weekly raffle accidentally gives away a visiting coach’s briefcase.',
                'The Last Biscuit':
                    'A bake sale raises enough money for a kettle or a new roof tile.',
                'Open to All':
                    'The committee must choose a new chair before the doors open for summer.',
            },
        },
        {
            overview:
                'A rent increase turns an unlikely group of regulars into amateur event organizers.',
            episodes: {
                'Cash Only':
                    'A handwritten receipt leads the treasurer to a forgotten fund.',
                'First Rehearsal':
                    'The choir and a brass band book the same room for Tuesday night.',
                'No More Raffles':
                    'An apprentice convinces the club to try a street festival.',
                'Corner Stall':
                    'Two friends compete for the only pitch with a power outlet.',
                'Borrowed Time':
                    'A plumbing leak forces the dress rehearsal onto a passing bus.',
                'Sunday Best':
                    'A downpour sends the whole festival through the club doors.',
            },
        },
        {
            overview:
                'The founders have one month to train a younger committee before the annual meeting.',
            episodes: {
                'The New Roster':
                    'Everyone signs up for the opening shift and nobody can lock up.',
                'Two Signatures':
                    'An invoice takes the new secretary across town on a borrowed bike.',
                'House Rules':
                    'A suggestion box fills with one persistent request for dancing.',
                'Ten Minutes Late':
                    'The pianist misses the first dance because of a rescue mission.',
                'Secret Ballot':
                    'An unexpected nomination splits the regulars into two camps.',
                'Lights Out':
                    'The new committee tests the fire alarm during the farewell toast.',
            },
        },
    ],
    'Tomorrow Bureau': [
        {
            overview:
                'The first group of analysts must decide which of tomorrow’s warnings to pursue.',
            episodes: {
                'Early Edition':
                    'A report dated tomorrow predicts a train closing on an empty track.',
                'Control Group':
                    'One team works without forecasts and discovers a discrepancy.',
                'Small Delays':
                    'A single rescheduled meeting changes the forecast for an entire ward.',
                'On Record':
                    'The analysts compare time stamps with a retired dispatcher.',
                'Blind Hour':
                    'The daily file arrives with sixty minutes of missing observations.',
                'Window Seat':
                    'An analyst spots her own departure in the final briefing.',
            },
        },
        {
            overview:
                'A second office starts issuing predictions that contradict the original forecasts.',
            episodes: {
                'Duplicate Copy':
                    'A courier delivers a second file with the same serial number.',
                'Two Bridges':
                    'Contradictory weather forecasts put both river crossings at risk.',
                'North Desk':
                    'The night supervisor follows a misdirected phone call.',
                'Field Work':
                    'A visit to a flood sensor turns up two rival maintenance crews.',
                'Shared Access':
                    'The bureaus exchange files minutes before a citywide outage.',
                'One Forecast':
                    'An overlooked footnote explains why the teams never agreed.',
            },
        },
        {
            overview:
                'As the programme closes, the analysts try to leave the city a safer way to plan.',
            episodes: {
                'Final Quarter':
                    'The bureau receives a closure notice signed by a future director.',
                'Missing Page':
                    'A torn map reveals the location of the original archive.',
                'Visitor Pass':
                    'A student asks the team to forecast one ordinary afternoon.',
                'Clock Drift':
                    'A misaligned office clock shifts the prediction window.',
                'Read Receipt':
                    'An analyst watches a message arrive before it is sent.',
                'A Blank Day':
                    'With no new forecast, the team faces a storm on its own.',
            },
        },
    ],
    'Alley Mask': [
        {
            overview:
                'A courier follows a trail of symbols between delivery stops in the old quarter.',
            episodes: {
                'Wrong Address':
                    'A folded street plan arrives inside an empty lunch bag.',
                'Blue Chalk':
                    'Fresh arrows appear behind the railway arches at daybreak.',
                'The Bell':
                    'A bicycle repairer recognizes the rhythm of a coded knock.',
                'Blind Turn':
                    'A shortcut through the market leads to a hidden garage.',
                'Wheel Marks':
                    'Two sets of tire tracks lead away from the same locked door.',
                'Fence Line':
                    'The courier finds the missing street on a mural behind the depot.',
            },
        },
        {
            overview:
                'A new delivery app begins assigning routes through streets that no longer exist.',
            episodes: {
                'New Customer':
                    'The first delivery goes to a demolished boarding house.',
                'Back Orders':
                    'The oldest invoices show a pattern of tiny overpayments.',
                Unsigned:
                    'A florist accepts a parcel meant for the courier herself.',
                'Depot Nine':
                    'A retired rider offers access to the former dispatch office.',
                'Fast Lane':
                    'A race across the city tests a theory about the routing system.',
                'Proof of Delivery':
                    'A collection of signatures identifies the intended recipient.',
            },
        },
        {
            overview:
                'A redevelopment plan threatens the alley network that connected the riders.',
            episodes: {
                'Street Survey':
                    'Survey markers appear beside three unregistered passages.',
                'Bike Parade':
                    'A night ride gives residents a chance to map the shortcuts.',
                'Right of Way':
                    'An old deed turns a loading dock into a public thoroughfare.',
                'Last Pickup':
                    'The team races to record the final route before a gate closes.',
                'Borrowed Wheels':
                    'A rival crew lends the riders cargo bikes for a rescue.',
                'On the Map':
                    'The courier presents a new street atlas at the public hearing.',
            },
        },
    ],
    'Neon Sparrow': [
        {
            overview:
                'A messenger traces a chain of reflected lights across the rain-soaked rooftops.',
            episodes: {
                'First Drop':
                    'A flash on a water tank interrupts the final delivery.',
                'The Glass Roof':
                    'A greenhouse owner recognizes a familiar signal.',
                'Dry Spell':
                    'The messenger recreates the reflection with a bucket of water.',
                'Bird Call':
                    'A sound engineer separates a whistle from the city noise.',
                'Six Floors Up':
                    'A locked staircase forces a detour through an empty hotel.',
                'The Receiver':
                    'A rooftop garden reveals who has been waiting for the messages.',
            },
        },
        {
            overview:
                'An abandoned weather station sends coordinates to the rooftop community.',
            episodes: {
                'Low Pressure':
                    'An inherited barometer starts printing numbers after midnight.',
                'Private Line':
                    'A telephone technician follows the wire to the observatory.',
                'Under Glass':
                    'A cracked lens reveals a second pattern in the light.',
                'Above the Fog':
                    'A balloon camera spots a hidden beacon above the hill.',
                'Call Sign': 'An old recording gives the operator a name.',
                'Weather Vane':
                    'The messenger turns a broken instrument toward its original target.',
            },
        },
        {
            overview:
                'Residents turn an improvised network into an early warning system for the rainy season.',
            episodes: {
                'Test Signal':
                    'A trial run wakes up a whole block before dawn.',
                'The Quiet Roof':
                    'A district at the edge of town cannot see the warnings.',
                'Spare Mirrors':
                    'A window dresser helps the crew bend light around a tower.',
                'Rain Gauge':
                    'A new storm exposes the limits of the homemade sensors.',
                'One More Light':
                    'A late volunteer carries the final lamp across the canal.',
                'After the Clouds':
                    'The first real warning is answered from an unexpected rooftop.',
            },
        },
    ],
    'Citizens of the Beacon': [
        {
            overview:
                'The first volunteers remember the night a single lamp brought their district together.',
            episodes: {
                'The Watchkeeper':
                    'A retired guard explains why he left one lamp burning.',
                'Street Level':
                    'A baker recalls guiding families through the old arcade.',
                'Transit Pass':
                    'A driver retraces an improvised emergency bus route.',
                'Shelter Desk':
                    'Two neighbors reunite at the school where they met.',
                'A Line of Windows':
                    'A photographer pieces together the first night from contact prints.',
                'Roll Call':
                    'The original volunteers gather to fill the gaps in the city record.',
            },
        },
        {
            overview:
                'The camera follows the invisible work of keeping the rescue network running.',
            episodes: {
                'Battery Bank':
                    'A technician tests hundreds of lamps before the winter shift.',
                'The Interpreter':
                    'A volunteer translates emergency notices for new arrivals.',
                'Drill Day':
                    'A school rehearses an evacuation with its youngest guides.',
                'River Team':
                    'Boat crews train alongside volunteers from both banks.',
                'Night Ledger':
                    'The coordinator reconstructs a call from a single pencil mark.',
                'Changing Hands':
                    'A new dispatcher takes the desk for the first time.',
            },
        },
        {
            overview:
                'Smaller towns adapt the city’s beacon system to their own streets and landscapes.',
            episodes: {
                'Far Bank':
                    'A ferry operator maps safe crossings for a riverside village.',
                'High Country': 'A mountain crew tests lamps in low cloud.',
                'Orchard Lane':
                    'Growers build a relay between scattered farmhouses.',
                'Passing Through':
                    'A roadside café becomes a meeting point for stranded travelers.',
                'The Spare Room':
                    'A librarian opens an overnight shelter in a reading room.',
                'Return Visit':
                    'The founding volunteers visit a network that now reaches the coast.',
            },
        },
    ],
};

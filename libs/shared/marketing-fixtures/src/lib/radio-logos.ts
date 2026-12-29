import { disk, line, shape, word } from './logo-shapes';

export const RADIO_LOGOS = {
    'signal-press':
        disk('ca1a43') +
        word('SP', 'fff', 69, 53, 70, 'italic') +
        line('ffbc93', 4, 'M34 22H72'),
    'burrow-bulletin':
        shape('ff9233', 'M9 96V45A41 41 0 0 1 91 45V96Z') +
        word('bb', '323043', 77, 59, 63),
    'twelve-minutes':
        disk('1f4bd1') +
        word('12', 'fff', 69, 54, 60) +
        line('fba333', 6, 'M50 10A40 40 0 0 1 90 50'),
    'east-quay':
        shape('17afac', 'M1 22H99V76H1Z') + word('E.Q.', '13243b', 63, 38, 81),
    'metro-window':
        shape('341f53', 'M7 7H93V93H7Z') +
        line('ff89b0', 12, 'M24 72V28L50 57 76 28V72'),
    'island-telegraph':
        disk('ffe984') +
        shape('126c7a', 'M17 50H83L65 77H35ZM45 10V46H17ZM55 18 76 46H55Z'),
    'wellside-report':
        disk('245d54') + word('W', 'b6f093', 70, 60, 74, 'serif'),
    'foxtail-news':
        shape('f25126', 'M2 85Q16 3 98 18Q82 90 2 85Z') +
        word('F', 'fff', 69, 48, 38, 'italic'),

    'sidewalk-voices':
        shape('643be8', 'M4 10H96V75H56L24 96V75H4Z') +
        word('SV', 'fff', 57, 39, 66),
    'curious-ear': disk('92eac4') + word('?', '134050', 79, 81, 47),
    'coffee-lines':
        shape('b45c38', 'M2 27H77V50Q77 75 55 82H26Q2 74 2 50Z') +
        line('b45c38', 8, 'M76 33C99 27 99 59 76 59M14 92H77') +
        line('ffc989', 5, 'M29 12V39M45 6V39'),
    'city-compass':
        disk('29324c') +
        shape('ff3565', 'M79 14 65 57 35 43Z') +
        shape('fff', 'M21 86 65 57 35 43Z'),
    'public-bench':
        shape('fbbe52', 'M1 20H99V80H1Z') +
        word('public', '342821', 61, 32, 89, 'serif'),
    'kitchen-debates':
        disk('df3540') +
        line('fff', 6, 'M33 21V78M21 21V40H45V21M66 21V78L69 50Q47 49 66 21'),
    'local-lantern':
        shape(
            'e57424',
            'M30 4H70L73 15H27ZM20 21H80L93 50 80 79H20L7 50ZM27 85H73L70 96H30Z'
        ) + word('L', 'fff4d9', 69, 53, 35, 'serif'),
    'workshop-diaries':
        shape('5984df', 'M5 10 95 5 98 85 8 95Z') +
        word('W/D', 'fff', 62, 37, 78),

    'copper-keys':
        disk('b06142') +
        shape(
            'ffedbd',
            'M20 26H32V51H37V74H20ZM43 51H48V26H54V51H58V74H43ZM64 51H69V26H81V74H64Z'
        ),
    'vinyl-harbor':
        disk('192632') +
        disk('178c9c', 36) +
        disk('192632', 31) +
        disk('fda097', 18) +
        disk('192632', 6),
    'linen-jazz':
        shape('f5e3c3', 'M9 11H91V89H9Z') +
        word('Ja', '9d3830', 54, 54, 56, 'serif') +
        word('zz', '9d3830', 80, 47, 51, 'italic'),
    'clarinet-club':
        disk('7b2254') +
        word('cc', 'ffcb42', 69, 63, 70, 'serif') +
        line('ffcb42', 4, 'M27 27H73'),
    'tiny-stage':
        shape('fc4e54', 'M6 17H94V61L50 89 6 61Z') +
        word('tiny', 'fff', 59, 38, 73),
    'midnight-cobble':
        disk('30388f') +
        shape('edd9a6', 'M61 14A34 34 0 1 0 85 64Q29 68 61 14Z') +
        disk('fff', 6, 73, 36),
    'swing-terrace':
        shape('ffb840', 'M0 13H100L76 87H0Z') +
        word('ST', '24223f', 70, 55, 66, 'italic'),
    'jazz-orchard':
        disk('4d8745') +
        shape('ffdb9c', 'M48 75V31H72V43H58V77Z') +
        disk('ffdb9c', 13, 45, 68) +
        shape('d6f49b', 'M44 43Q16 42 21 21Q45 21 44 43Z'),

    'maple-hall': shape(
        'a43132',
        'M4 41 28 44 21 22 40 33 51 3 62 33 80 22 73 44 96 41 86 60 93 66 56 75 56 95H45V75L7 66 14 60Z'
    ),
    'crystal-suite':
        shape('4d82ca', 'M0 31 25 9H75L100 31 50 92Z') +
        shape('93e2f9', 'M24 31 50 9 76 31 50 92Z'),
    'reed-chamber':
        disk('eedab8') + line('11544c', 6, 'M32 71V36M50 83V19M68 66V30'),
    'studio-cello':
        disk('863728') +
        word('S', 'f9e1a8', 74, 71, 55, 'serif') +
        line('f7c091', 3, 'M49 10V90'),
    'walnut-piano':
        shape('613d2d', 'M4 8H96V92H4Z') +
        word('wp', 'fff1ce', 64, 51, 75, 'serif'),
    'viola-valley':
        disk('4b267d') +
        line('edafd6', 5, 'M23 27 50 81 77 27M38 27 50 53 62 27'),
    'flute-forest':
        shape('16856e', 'M2 90 34 22 41 35 55 4 76 52 82 39 99 90Z') +
        line('d4fcbe', 6, 'M42 77 56 45 70 77'),
    'brass-balcony':
        disk('303047') +
        word('B', 'ffce61', 74, 71, 55, 'serif') +
        line('ffce61', 3, 'M28 80H72'),
};

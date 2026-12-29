import { disk, line, shape, word } from './logo-shapes';

export const SPECIALTY_LOGOS = {
    'prism-reel':
        shape('ff4060', 'M8 3 55 27 8 96Z') +
        shape('9c4dfa', 'M8 96 55 27 94 48Z') +
        shape('ffb745', 'M8 96 46 63 94 48Z'),
    'velvet-take':
        disk('b50745') +
        word('V', 'ffe7bb', 78, 84, 66, 'serif') +
        disk('ffba4a', 6, 74, 71),
    'pixel-jester':
        shape(
            '8541fc',
            'M5 26H21V39H34V21H43V9H57V21H66V39H79V26H95V54H83V82H70V92H30V82H17V54H5Z'
        ) + shape('83f5ec', 'M28 52H41V64H28ZM59 52H72V64H59ZM41 72H59V80H41Z'),
    'lantern-noir':
        shape('161719', 'M3 3H97V97H3Z') +
        word('NOIR', 'f2ebda', 63, 36, 86, 'serif') +
        shape('ed3c33', 'M50 10 57 23 50 34 43 23Z'),
    'silver-quill':
        disk('284285') +
        shape(
            'eef3ff',
            'M19 85 32 59Q20 21 82 15L74 43 53 54 68 52Q58 67 36 66ZM32 60 60 32 39 61Z'
        ),
    'comet-screen':
        shape('ff6540', 'M2 85 52 21 59 50 92 61Z') +
        disk('ffbc26', 31, 65, 41) +
        shape('892536', 'M56 23 82 41 56 59Z'),
    'studio-taffy':
        shape('f55f98', 'M2 23 26 34H74L98 23V77L74 66H26L2 77Z') +
        disk('fddb31', 30) +
        word('T', '732a83', 69, 52, 36),
    'copper-stage':
        shape('cd6122', 'M8 89V44A42 42 0 0 1 92 44V89Z') +
        shape('fcd4a0', 'M21 21H79L59 52 78 84H22L41 52Z') +
        disk('6e211b', 11, 50, 53),

    'rhythm-fox':
        shape('ff5d21', 'M5 4 41 29H59L95 4 84 67 50 95 16 67Z') +
        shape('fff2da', 'M12 48Q40 52 50 79Q60 52 88 48L85 68 50 95 15 68Z') +
        disk('1c1e39', 8, 50, 81),
    'coral-chord':
        disk('fa4e67') +
        line('fff7e2', 8, 'M19 46V54M35 32V68M50 19V81M65 36V64M81 43V57'),
    'echo-arcade':
        shape('2f2a64', 'M5 17 50 0 95 17V83L50 100 5 83Z') +
        shape('1dffd7', 'M21 25H79V36H21ZM21 45H65V56H21ZM21 65H79V76H21Z'),
    'bluebell-jazz':
        shape('3347db', 'M5 77Q20 72 20 34A30 30 0 0 1 80 34Q80 72 95 77Z') +
        disk('f2b638', 9, 50, 86) +
        word('jazz', 'fff', 59, 27, 61, 'italic'),
    'brass-finch':
        disk('203756') +
        shape('ffc344', 'M16 45 45 51Q54 15 85 34L75 41Q68 87 30 74L45 62Z') +
        disk('17374e', 4, 64, 35),
    'tempo-orchard':
        disk('42b16b', 32, 35, 62) +
        disk('15694c', 25, 71, 68) +
        line('fc7147', 8, 'M62 48V9L32 20V56') +
        disk('ffd84b', 10, 26, 57) +
        disk('ffd84b', 10, 56, 48),
    'neon-waltz':
        disk('251044') +
        line('ff55dc', 7, 'M14 37 34 71 50 37 66 71 86 37') +
        line('61f7ea', 6, 'M28 25H72'),
    'piano-jetty':
        shape('0e8196', 'M4 13H96V87H4Z') +
        shape(
            'fffde3',
            'M13 24H30V50H35V76H13ZM40 50H46V24H54V50H60V76H40ZM65 50H70V24H87V76H65Z'
        ),

    'wild-sundial':
        disk('ffab18') +
        shape('582b37', 'M3 57 63 27 30 60 64 58 16 80ZM63 85 67 42 94 65Z'),
    'fjord-compass':
        disk('1465a5') +
        shape('fff', 'M50 10 69 60 50 53 31 60Z') +
        shape('50e0c3', 'M14 60 50 70 86 60 50 88Z'),
    'juniper-trails':
        shape('1b8352', 'M0 85 41 8 53 31 67 10 100 85Z') +
        shape('fffac9', 'M20 85Q16 66 54 59T45 41Q91 56 61 63T45 85Z'),
    'mangrove-lens':
        disk('115951') +
        disk('80c657', 33) +
        disk('073c47', 23) +
        shape('dcf391', 'M47 54Q46 20 90 12Q86 53 47 54Z'),
    'cloud-trek':
        disk('8dd9fa') +
        shape('fff', 'M9 49Q8 31 24 31A15 15 0 1 1 53 33Q72 31 75 49Z') +
        shape('2769b2', 'M9 71 45 40 56 51 71 33 95 61Q65 117 9 71Z'),
    'dune-ferry':
        disk('ffe0a6') +
        disk('fa683d', 18, 55, 33) +
        shape('ee9f56', 'M3 53Q62 68 83 21Q105 52 78 85H21Z') +
        shape('ae4734', 'M5 38Q21 61 91 71Q68 108 30 92Q-1 75 5 38Z'),
    'tern-island':
        disk('02aabe') +
        shape('fff', 'M9 26 45 41 86 22 51 53 50 70Z') +
        shape('ffd663', 'M14 73Q50 62 86 73Q49 119 14 73Z'),
    'polar-fern':
        disk('154764') +
        line('9effdb', 7, 'M50 18V82M20 50H80M28 28 72 72M28 72 72 28') +
        disk('fafae3', 11),

    'mint-apron':
        shape('267760', 'M30 7H70L75 32 92 46V92H8V46L25 32Z') +
        shape('adffd0', 'M28 48H72V55Q50 96 28 55Z') +
        disk('fdc862', 8, 50, 28),
    'clay-compass':
        disk('cc5c3a') +
        shape('ffedce', 'M15 15 67 33 85 85 33 67ZM50 37 37 50 50 63 63 50Z'),
    'loom-loft':
        shape('8151c4', 'M6 4H28V72H94V94H6Z') +
        shape('ea619b', 'M39 4H61V39H94V61H39Z') +
        shape('fbbf58', 'M72 4H94V28H72Z'),
    'mosaic-lab':
        shape('ff9035', 'M4 4H47V47H4Z') +
        shape('137dac', 'M53 4Q96 4 96 47H53Z') +
        disk('ee4954', 22, 26, 74) +
        shape('26ba98', 'M53 53H96L53 96Z'),
    'cedar-bench':
        disk('dcab74') +
        shape(
            '72462b',
            'M17 37H83V51H17ZM26 56H39L33 75H20ZM61 56H74L80 75H67Z'
        ) +
        line('72462b', 4, 'M34 22H66M34 29H66'),
    'pocket-circuit':
        shape('232d4a', 'M11 3H89V65L50 97 11 65Z') +
        line('37d6f1', 7, 'M32 58V28H66V43L49 61V75') +
        disk('bafe44', 9, 32, 55) +
        disk('bafe44', 9, 67, 28),
    'orchid-desk':
        shape(
            'e6458d',
            'M50 87Q3 81 4 32Q28 29 37 46Q31 20 50 6Q69 20 63 46Q72 29 96 32Q97 81 50 87Z'
        ) + disk('ffc857', 13, 50, 66),
    'brass-kettle':
        line('d09022', 8, 'M21 47A29 29 0 0 1 79 47') +
        shape('ffb625', 'M3 34 31 50H83V62Q81 85 66 88H36Q16 80 20 59Z') +
        line('874b2b', 6, 'M39 44H65M45 75H62'),
};

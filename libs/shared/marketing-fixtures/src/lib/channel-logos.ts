import { disk, line, shape, word } from './logo-shapes';

// Slugs are stable when either provider reorders the catalog. Keep the primary
// silhouette recognizable at list size, even if a small wordmark disappears.
export const CHANNEL_LOGOS = {
    'aurora-news':
        shape('ff3b34', 'M0 80 37 10H60L23 80Z') +
        shape('ff7953', 'M51 40 64 16 97 80H71Z') +
        disk('ffba35', 11, 47, 69),
    'civic-one':
        shape('2156e1', 'M5 8H95V92H5Z') +
        shape('fff', 'M32 29 53 16H67V67H49V36L32 46Z') +
        word('CIVIC', 'fff', 86, 19, 64),
    'market-finch':
        disk('0d423a') +
        shape('69f9b9', 'M13 44 43 51 84 19 72 49 36 76Z') +
        shape('faffd1', 'M44 26 88 17 42 46Z'),
    'harbor-wire':
        shape('1362bd', 'M4 13H96V74L50 95 4 74Z') +
        shape('fff', 'M23 23H41V39H59V23H77V62H59V51H41V62H23Z') +
        line('41defe', 6, 'M20 70Q35 65 50 72T80 70'),
    'signal-borough': shape(
        'ff5335',
        'M4 79V44L25 37V79ZM39 79V29L60 22V79ZM74 79V14L95 7V79Z'
    ),
    'alpine-window':
        disk('dff4ff') +
        disk('ff673c', 12, 66, 29) +
        shape('013e83', 'M3 62 37 19 59 51 71 38 96 62Q50 125 3 62Z') +
        shape('8de1ff', 'M36 35 40 49 24 58Z'),
    'ferryline-news':
        shape('0077b7', 'M1 22H99L89 62H1Z') +
        word('FL', 'fff', 55, 40, 58, 'italic') +
        shape('f83b52', 'M1 65H85L68 83H1Z') +
        word('NEWS', 'fff', 80, 16, 46),
    'metro-kite':
        shape('ee2849', 'M50 0 98 46 50 99 2 46Z') +
        shape('fff', 'M22 64V31H35L50 46 65 31H78V64H65V48L50 63 35 48V64Z'),
    'delta-bulletin':
        shape('ff961a', 'M49 1 98 86H2ZM49 31 27 70H72Z') +
        shape('fc513b', 'M40 63 49 46 59 63Z'),
    'vista-weather':
        disk('087adb') +
        disk('ffd33e', 20, 61, 38) +
        shape(
            'fff',
            'M30 74A16 16 0 0 1 28 42A20 20 0 0 1 65 49A13 13 0 1 1 68 74Z'
        ),

    'fieldside-sports':
        shape('b3fc1c', 'M5 84 30 14H99L92 32H47L44 41H82L76 58H38L29 84Z') +
        shape('1bc576', 'M39 84 46 65H73L66 84Z'),
    'motion-arena':
        shape('f54a1e', 'M0 73 28 19H48L20 73ZM30 73 58 19H79L51 73Z') +
        shape('ff9d28', 'M61 73 82 32 99 73Z'),
    'summit-pace': shape(
        'fe4e55',
        'M0 81 44 9H62L20 81ZM27 81 63 24 99 81H76L63 58 48 81Z'
    ),
    'courtside-owl':
        shape('863be5', 'M4 6 50 26 96 6 90 67 50 96 10 67Z') +
        disk('fff', 15, 31, 47) +
        disk('fff', 15, 69, 47) +
        disk('212344', 8, 36, 47) +
        disk('212344', 8, 64, 47) +
        shape('ffc344', 'M40 63H60L50 76Z'),
    'sprint-house':
        shape(
            'ffdb14',
            'M10 19H99L91 36H42L38 44H87L68 82H2L11 65H55L59 57H10L21 36H2Z'
        ) + shape('ff6554', 'M0 52H12L6 62H0Z'),
    'paddle-ridge':
        disk('007e82') +
        shape(
            'fff',
            'M26 73Q12 60 22 51L34 42 53 48 62 67 50 79Q41 87 26 73Z'
        ) +
        line('fff', 9, 'M41 59 77 19') +
        line('56f5dc', 6, 'M62 81 81 62'),
    'velvet-pitch':
        shape('901438', 'M6 8H94V54Q91 81 50 98Q9 81 6 54Z') +
        shape('ffdd9e', 'M17 20H39L50 53 61 20H83L59 76H41Z'),
    'rink-valley':
        shape('07a5f4', 'M2 14H25L50 61 75 14H98L58 87H42Z') +
        shape('91ddff', 'M35 14H65L50 44Z'),
    'wheel-grove':
        disk('161e25') +
        line('39e5b3', 8, 'M52 15A35 35 0 1 0 85 51') +
        shape('e6ff47', 'M22 54 88 19 62 67 51 52Z'),
    'boxwood-court':
        disk('ff752e') +
        line(
            '291b24',
            6,
            'M4 50H96M50 4V96M16 19Q54 50 16 81M84 19Q46 50 84 81'
        ),

    'horizon-kids':
        shape('ff6b39', 'M4 60A46 46 0 0 1 96 60H80A30 30 0 0 0 20 60Z') +
        shape('ffce33', 'M23 60A27 27 0 0 1 77 60H61A11 11 0 0 0 39 60Z') +
        shape('7255f9', 'M8 62H92Q87 93 50 93T8 62Z') +
        word('kids', 'fff', 84, 25, 55),
    'kitchen-lab':
        disk('f14d48') +
        shape(
            'fffae7',
            'M30 57A15 15 0 1 1 32 27A20 20 0 0 1 68 27A15 15 0 1 1 70 57V67H30ZM30 72H70V80H30Z'
        ) +
        line('f14d48', 5, 'M43 47V57M57 47V57'),
    'acorn-workshop':
        shape('f49b26', 'M17 44H83V51Q79 80 50 94Q21 80 17 51Z') +
        shape('a5432e', 'M9 39Q8 17 42 15L46 4H59L55 15Q93 16 91 39Z') +
        disk('542b24', 4, 36, 57) +
        disk('542b24', 4, 64, 57) +
        line('542b24', 4, 'M43 66Q50 74 57 66'),
    'meadow-pals':
        disk('ff80ae', 22, 28, 30) +
        disk('ff80ae', 22, 72, 30) +
        disk('ff80ae', 22, 71, 71) +
        disk('ff80ae', 22, 29, 71) +
        disk('ffdc2f', 26) +
        disk('42124a', 4, 40, 44) +
        disk('42124a', 4, 60, 44) +
        line('42124a', 4, 'M40 55Q50 68 60 55'),
    'kite-nest':
        line('ff9250', 5, 'M52 59Q22 65 42 84T14 90') +
        shape('ff545d', 'M12 32 62 3 53 43Z') +
        shape('17c5e0', 'M12 32 53 43 46 79Z') +
        shape('ffcd20', 'M62 3 96 26 46 79Z'),
    'plum-pocket':
        shape('50be6a', 'M47 24Q51 2 83 3Q75 29 47 24Z') +
        shape('a141e5', 'M50 29C3 9-9 90 50 96C109 90 97 9 50 29Z') +
        word('p!', 'fff', 72, 49, 47),
    'marble-mouse':
        disk('6084ff', 23, 25, 28) +
        disk('6084ff', 23, 75, 28) +
        disk('ffbfc3', 12, 25, 28) +
        disk('ffbfc3', 12, 75, 28) +
        disk('6084ff', 36, 50, 59) +
        disk('fff', 19, 50, 72) +
        disk('151d6f', 8, 50, 63) +
        disk('151d6f', 4, 35, 48) +
        disk('151d6f', 4, 65, 48),
    'lantern-patch':
        disk('4034ab') +
        shape(
            'ffdc58',
            'M51 12 61 37 89 40 68 58 73 86 50 71 26 86 32 58 10 40 39 37Z'
        ) +
        line('60237d', 5, 'M40 51Q50 67 60 51'),
    'home-sprout':
        shape('09975d', 'M5 43 50 9 95 43 86 54 80 50V90H20V50L14 54Z') +
        shape(
            'c8fa63',
            'M52 79H45V65Q28 64 28 46Q42 45 47 54Q48 36 69 35Q70 58 52 60Z'
        ),
    'poppy-table':
        disk('f84733', 26, 28, 41) +
        disk('f84733', 26, 72, 41) +
        disk('ff824b', 26, 50, 26) +
        disk('fecc40', 17, 50, 44) +
        shape('249267', 'M8 69H92Q50 125 8 69Z'),

    'atlas-docs':
        disk('f2d164') +
        line(
            '183134',
            4,
            'M8 48H92M50 6C20 22 20 78 50 94C80 78 80 22 50 6M14 25Q50 39 86 25M14 75Q50 61 86 75'
        ) +
        shape('142429', 'M0 35H100V65H0Z') +
        word('ATLAS', 'fff', 59, 24, 89),
    'night-music':
        disk('743be4') +
        shape(
            'fff',
            'M30 60V29L75 18V61A14 11 0 1 1 64 50V36L41 42V72A14 11 0 1 1 30 60Z'
        ) +
        disk('f4cbff', 5, 24, 26),
    'reef-journal':
        disk('007ead') +
        line(
            '78ffdf',
            8,
            'M48 84V31M48 70Q22 64 22 40M48 52Q74 55 74 26M48 36Q32 37 32 22M49 72 74 62'
        ),
    'gallery-loft':
        shape('fc612e', 'M7 6H89V26H27V73H7Z') +
        shape('ee438a', 'M93 94H11V74H73V27H93Z') +
        disk('feb523', 18),
    'planet-crane':
        disk('ff5d43', 30, 63, 38) +
        shape('157a91', 'M1 22 48 53 96 27 59 68 26 92 37 66Z'),
    'copper-atlas':
        disk('963e20') +
        line('ffdb9e', 5, 'M16 81 50 15 84 81M50 18V78M30 56H70') +
        disk('fff0d4', 9, 50, 56),
    'timber-vault':
        shape('176648', 'M50 1 90 54H75L99 83H58V96H42V83H1L25 54H10Z') +
        shape('dbd98c', 'M50 28 65 54H56L69 72H50Z'),
    'frame-foundry':
        shape('f76531', 'M3 9H97V91H3ZM18 24V76H82V24Z') +
        shape('f76531', 'M39 32 68 50 39 68Z'),
    'vinyl-garden':
        disk('142a24') +
        disk('ff89a1', 32) +
        disk('142a24', 24) +
        disk('ffdb63', 12) +
        shape('80dc69', 'M57 39Q56 7 95 5Q91 39 57 39Z'),
    'stage-lantern':
        shape(
            'be2c59',
            'M5 7H95V93H67Q88 74 71 55L50 22 29 55Q12 74 33 93H5Z'
        ) + disk('ffbe50', 19, 50, 72),
};

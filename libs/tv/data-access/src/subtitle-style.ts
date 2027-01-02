/** The choices LG's media service accepts for subtitles it draws. */
export const subtitleChoices = {
    size: [
        { id: 0, label: 'Small' },
        { id: 1, label: 'Medium' },
        { id: 2, label: 'Large' },
        { id: 3, label: 'XL' },
        { id: 4, label: 'XXL' },
    ],
    color: [
        { id: 'white', label: 'White' },
        { id: 'yellow', label: 'Yellow' },
        { id: 'green', label: 'Green' },
    ],
    background: [
        { id: 'none', label: 'Transparent', opacity: 0 },
        { id: 'dim', label: 'Dim', opacity: 128 },
        { id: 'solid', label: 'Solid', opacity: 255 },
    ],
    position: [
        { id: -3, label: 'Lowest' },
        { id: -1, label: 'Low' },
        { id: 2, label: 'Raised' },
        { id: 4, label: 'High' },
    ],
} as const;

export type SubtitleSetting = keyof typeof subtitleChoices;
export type SubtitleStyle = {
    [K in SubtitleSetting]: (typeof subtitleChoices)[K][number]['id'];
};
export const defaultSubtitleStyle: SubtitleStyle = {
    size: 1,
    color: 'white',
    background: 'none',
    position: -1,
};

/**
 * The emoji the profile form offers as a grid, so that nobody needs the
 * system emoji keyboard. Each is one grapheme the server accepts (see
 * `isSingleEmoji`) and old enough (Emoji 11 or earlier) to render on the TV
 * shells. Any other emoji can still be pasted into the form's field.
 */
export const PROFILE_EMOJI_CHOICES: readonly string[] = [
    '😀',
    '😎',
    '🤓',
    '🥳',
    '🤠',
    '👻',
    '🤖',
    '👽',
    '🦊',
    '🐼',
    '🐱',
    '🐶',
    '🦁',
    '🐸',
    '🐧',
    '🦉',
    '🦄',
    '🐝',
    '🧸',
    '⚽',
    '🏀',
    '🎮',
    '🎸',
    '🎬',
    '🎨',
    '📚',
    '🚀',
    '🍕',
    '⭐',
    '🌈',
    '🔥',
];

import { isSingleEmoji } from './profile-appearance';
import { PROFILE_EMOJI_CHOICES } from './profile-emoji-choices';

describe('PROFILE_EMOJI_CHOICES', () => {
    it('offers only emoji the profile form and the server accept', () => {
        for (const emoji of PROFILE_EMOJI_CHOICES)
            expect([emoji, isSingleEmoji(emoji)]).toEqual([emoji, true]);
    });

    it('fills whole rows together with the letter cell', () => {
        expect(PROFILE_EMOJI_CHOICES).toHaveLength(31);
        expect(new Set(PROFILE_EMOJI_CHOICES).size).toBe(31);
    });
});

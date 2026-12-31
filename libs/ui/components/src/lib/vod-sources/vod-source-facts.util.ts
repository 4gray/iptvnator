import {
    isKnownLanguageTag,
    vodSourceLanguage,
    type VodSourceDescriptor,
} from '@iptvnator/shared/interfaces';
import {
    isVodSourceUnchecked,
    METADATA_SLOTS,
    vodSourceFieldText,
} from './vod-source-tags';

/** One half of what is known about a copy. */
interface VodSourceValues {
    /** "4K", shown first and in bold. */
    quality: string | null;
    /** Codec, container and audio, as the provider writes them. */
    values: string[];
    /** Language codes; the view turns them into names. */
    languages: string[];
}

/**
 * What a copy is, split by who says so: `stated` comes from the provider,
 * `guessed` is read off its title or categories and has to be shown as such.
 */
export interface VodSourceFacts {
    stated: VodSourceValues;
    guessed: VodSourceValues;
}

export function vodSourceFacts(source: VodSourceDescriptor): VodSourceFacts {
    const facts: VodSourceFacts = {
        stated: { quality: null, values: [], languages: [] },
        guessed: { quality: null, values: [], languages: [] },
    };

    for (const slot of METADATA_SLOTS) {
        const field = source[slot];
        if (!field) {
            continue;
        }
        const half =
            field.provenance === 'parsed' ? facts.guessed : facts.stated;
        const text = vodSourceFieldText(slot, field);
        if (slot === 'quality') {
            half.quality = text;
        } else {
            half.values.push(text);
        }
    }

    const spoken = source.audioLanguage;
    if (spoken) {
        (spoken.provenance === 'parsed'
            ? facts.guessed
            : facts.stated
        ).languages.push(spoken.value);
        return facts;
    }

    // A short word before a pipe can be anything ("VIP | Film"); only a real
    // language is worth naming here.
    const guess = vodSourceLanguage(source);
    if (
        guess &&
        isKnownLanguageTag(guess) &&
        !facts.guessed.values.some(
            (value) => value.toLowerCase() === guess.toLowerCase()
        )
    ) {
        facts.guessed.languages.push(guess);
    }
    return facts;
}

export function hasVodSourceValues(half: VodSourceValues): boolean {
    return (
        half.quality !== null ||
        half.values.length > 0 ||
        half.languages.length > 0
    );
}

/**
 * Whether a check has something to add: a verdict, or what the provider says
 * about the copy. A reopened page keeps the verdict of a recent check but not
 * the facts that came with it. A Stalker portal states none.
 */
export function canCheckVodSource(source: VodSourceDescriptor): boolean {
    return (
        isVodSourceUnchecked(source) ||
        (source.portalType !== 'stalker' &&
            source.probe.status !== 'probing' &&
            !hasVodSourceValues(vodSourceFacts(source).stated))
    );
}

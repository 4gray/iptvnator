/** The picture of a card, drawn by `WhatsNewArtComponent`. */
export type WhatsNewArt = 'skip-intro' | 'paste-source' | 'copies' | 'themes';

/** Who a card is for. A missing condition means everyone. */
interface WhatsNewCondition {
    readonly app?: 'desktop' | 'web';
    readonly source?: 'xtream';
}

export interface WhatsNewCard {
    readonly id: string;
    readonly art: WhatsNewArt;
    readonly titleKey: string;
    readonly textKey: string;
    readonly for?: WhatsNewCondition;
}

export interface WhatsNewRelease {
    /** Major and minor, `0.27`. Patch releases share the minor's cards. */
    readonly version: string;
    /** In order of interest, up to five. A viewer sees the first three that fit. */
    readonly cards: readonly WhatsNewCard[];
    /** Short lines under "Also in this version" in Settings > About. */
    readonly alsoKeys: readonly string[];
}

/**
 * The novelties of each stable minor release, newest first. The texts live in
 * the locale files under `WHATS_NEW`; how to write an entry is described in
 * docs/architecture/release-pipeline.md ("What's new cards"). A release with
 * nothing to show gets an entry with empty lists.
 */
export const WHATS_NEW_RELEASES: readonly WhatsNewRelease[] = [
    {
        version: '0.27',
        cards: [
            {
                id: 'skip-intro',
                art: 'skip-intro',
                titleKey: 'WHATS_NEW.V0_27.SKIP_INTRO_TITLE',
                textKey: 'WHATS_NEW.V0_27.SKIP_INTRO_TEXT',
            },
            {
                id: 'paste-source',
                art: 'paste-source',
                titleKey: 'WHATS_NEW.V0_27.PASTE_SOURCE_TITLE',
                textKey: 'WHATS_NEW.V0_27.PASTE_SOURCE_TEXT',
            },
            {
                id: 'copies',
                art: 'copies',
                titleKey: 'WHATS_NEW.V0_27.COPIES_TITLE',
                textKey: 'WHATS_NEW.V0_27.COPIES_TEXT',
                for: { app: 'desktop', source: 'xtream' },
            },
            {
                id: 'themes',
                art: 'themes',
                titleKey: 'WHATS_NEW.V0_27.THEMES_TITLE',
                textKey: 'WHATS_NEW.V0_27.THEMES_TEXT',
            },
        ],
        alsoKeys: [
            'WHATS_NEW.V0_27.ALSO_PICTURE',
            'WHATS_NEW.V0_27.ALSO_LANGUAGE',
        ],
    },
];

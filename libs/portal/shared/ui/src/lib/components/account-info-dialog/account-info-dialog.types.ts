/** View model of the shared account-info dialog (Xtream and Stalker). */
export type AccountInfoLoadState = 'loading' | 'ready' | 'error';

/** A piece of text that is either shown verbatim or translated as a key. */
export interface AccountInfoText {
    text: string;
    translate?: boolean;
}

export interface AccountInfoPill extends AccountInfoText {
    modifier?: 'active' | 'trial' | 'cached';
}

/** The hero message; `retry` adds an inline Retry button next to it. */
export interface AccountInfoMessage extends AccountInfoText {
    retry?: boolean;
}

export interface AccountInfoStat {
    icon: string;
    labelKey: string;
    value: string;
    /** Usage meter in percent; null or absent draws no meter. */
    meter?: number | null;
    warning?: boolean;
}

export interface AccountInfoRow {
    labelKey: string;
    value: string;
    mono?: boolean;
    tone?: 'accent' | 'positive' | 'warning';
    /** The value is a translation key. */
    translateValue?: boolean;
}

export interface AccountInfoChip {
    value: string;
    /** Translated prefix, such as the port kind. */
    labelKey?: string;
}

interface AccountInfoChipGroup {
    labelKey: string;
    mono?: boolean;
    items: readonly AccountInfoChip[];
}

export interface AccountInfoPanel {
    titleKey: string;
    descriptionKey?: string;
    rows: readonly AccountInfoRow[];
    /** Shown instead of the rows when there are none. */
    empty?: { titleKey: string; descriptionKey: string };
    chips?: AccountInfoChipGroup;
}

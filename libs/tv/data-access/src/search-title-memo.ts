import { normalizeTitleKeys } from '@iptvnator/shared/interfaces';

type Row = Record<string, unknown>;
const MAX_TITLES = 30000;
const MAX_TITLE_UNITS = 512;
const MAX_MEMO_UNITS = 1500000;

export interface SearchTitleMemo {
    type: string;
    data: Row[];
    titles: Map<string, string>;
    units: number;
}

/** New strings are staged per scan and only retained when that owner completes. */
export class SearchTitleScan {
    private additions = new Map<string, string>();
    private units = 0;
    constructor(private base?: SearchTitleMemo) {}

    normalize(title: string): string {
        const cached =
            this.base?.titles.get(title) ?? this.additions.get(title);
        if (cached !== undefined) return cached;
        const normalized = normalizeTitleKeys(title).exact;
        const units = title.length + normalized.length;
        if (
            title.length <= MAX_TITLE_UNITS &&
            normalized.length <= MAX_TITLE_UNITS &&
            (this.base?.titles.size ?? 0) + this.additions.size < MAX_TITLES &&
            (this.base?.units ?? 0) + this.units + units <= MAX_MEMO_UNITS
        ) {
            this.additions.set(title, normalized);
            this.units += units;
        }
        return normalized;
    }

    commit(type: string, data: Row[]): SearchTitleMemo {
        const memo = this.base ?? {
            type,
            data,
            titles: new Map<string, string>(),
            units: 0,
        };
        this.additions.forEach((value, key) => memo.titles.set(key, value));
        memo.units += this.units;
        return memo;
    }
}

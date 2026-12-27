import { computed } from '@angular/core';
import {
    CATALOG_QUALITIES,
    catalogCardLanguages,
    matchesCatalogLabels,
    type PortalCatalogItemProgress,
    type PortalCatalogLabels,
    resolveCatalogLabelLanguages,
} from '@iptvnator/portal/shared/util';
import type { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import type { SettingsStore } from '@iptvnator/services';

type Store = InstanceType<typeof XtreamStore>;
type Settings = InstanceType<typeof SettingsStore>;
type CardVersions = Parameters<ReturnType<Store['catalogLabelsOf']>>[1];

export interface XtreamCatalogLabels extends PortalCatalogLabels {
    /** Labels, name and year of a card; nothing while the lab is off. */
    cardInfo(
        item: Record<string, unknown>,
        versions?: CardVersions
    ): Pick<
        PortalCatalogItemProgress,
        'languages' | 'title' | 'versionFormats' | 'year'
    >;
}

/** The lab "Language and quality labels" on the Xtream catalog. */
export function createXtreamCatalogLabels(
    store: Store,
    settings: Settings
): XtreamCatalogLabels {
    const options = computed(() => {
        const labs = settings.resolvedLabs?.();
        return labs?.catalogLabels ? labs.catalogLabelsOptions : null;
    });
    const ownLanguages = computed(() => {
        const chosen = options();
        return chosen
            ? resolveCatalogLabelLanguages(chosen.languages, {
                  uiLanguage: settings.language?.(),
                  audioLanguage: settings.playerAudioLanguage?.(),
              })
            : [];
    });
    return {
        enabled: computed(() => options() !== null),
        ownLanguages,
        facets: store.catalogLabelFacets,
        language: store.activeLanguage,
        quality: store.activeQuality,
        setLanguage: (language) => store.setLanguageFilter(language),
        setQuality: (quality) => store.setQualityFilter(quality),
        cardInfo(item, versions) {
            const active = options();
            const copies = active
                ? store.catalogLabelsOf()(item, versions)
                : [];
            if (!active || !copies.length) return {};
            const [shown] = copies;
            // "4K" beside a chosen language means 4K in that language.
            const listed = copies.filter((copy) =>
                matchesCatalogLabels(copy, {
                    language: store.activeLanguage(),
                    quality: null,
                })
            );
            return {
                languages: catalogCardLanguages(copies, ownLanguages()),
                versionFormats: CATALOG_QUALITIES.filter((quality) =>
                    listed.some((copy) => copy.quality === quality)
                ),
                ...(active.cleanTitles
                    ? {
                          title: shown.title,
                          ...(shown.year ? { year: shown.year } : {}),
                      }
                    : {}),
            };
        },
    };
}

import {
    DEFAULT_LABS_SETTINGS,
    EXPLORE_LAB,
    findLabDefinition,
    isLabEnabled,
    LAB_DEFINITIONS,
    labCapability,
    labOptionsKey,
    labsForRuntime,
    labsWithLegacySwitches,
    normalizeLabsSettings,
    type LabDefinition,
} from './labs-settings';

describe('normalizeLabsSettings', () => {
    it('keeps every lab off when nothing was stored', () => {
        expect(normalizeLabsSettings(undefined)).toEqual(DEFAULT_LABS_SETTINGS);
        expect(normalizeLabsSettings(null)).toEqual(DEFAULT_LABS_SETTINGS);
        expect(normalizeLabsSettings('on')).toEqual(DEFAULT_LABS_SETTINGS);
    });

    it('turns a lab on only for an explicit true', () => {
        expect(normalizeLabsSettings({ explore: true }).explore).toBe(true);
        expect(normalizeLabsSettings({ explore: 'true' }).explore).toBe(false);
        expect(normalizeLabsSettings({ explore: 1 }).explore).toBe(false);
    });

    it('keeps offered option values and drops the rest', () => {
        expect(
            normalizeLabsSettings({
                explore: true,
                exploreOptions: { maxLinks: 16, availableOnly: true },
            })
        ).toEqual({
            explore: true,
            exploreOptions: { maxLinks: 16, availableOnly: true },
            sports: false,
            forYou: false,
            stalkerCatalog: false,
            webCatchUp: false,
            catalogLabels: false,
            catalogLabelsOptions: { languages: [], cleanTitles: true },
        });
        // A lab without options keeps only its switch.
        expect(normalizeLabsSettings({ sports: true }).sports).toBe(true);
        expect(
            normalizeLabsSettings({ sportsOptions: { any: 1 } })
        ).not.toHaveProperty('sportsOptions');
        expect(
            normalizeLabsSettings({ exploreOptions: { maxLinks: 99 } })
                .exploreOptions
        ).toEqual(DEFAULT_LABS_SETTINGS.exploreOptions);
    });
});

describe('the language and quality labels lab', () => {
    const options = (value: unknown) =>
        normalizeLabsSettings({ catalogLabelsOptions: value })
            .catalogLabelsOptions;

    it('keeps language codes in their order and drops anything else', () => {
        expect(
            options({ languages: ['de', 'nordic', 'de', 7, 'D E'] }).languages
        ).toEqual(['de', 'nordic']);
        expect(options({ languages: 'de' }).languages).toEqual([]);
    });

    it('shows clean titles unless they were switched off', () => {
        expect(options({}).cleanTitles).toBe(true);
        expect(options({ cleanTitles: false }).cleanTitles).toBe(false);
    });
});

describe('a switch that became a lab', () => {
    it('keeps the Stalker catalog copy on for whoever had the old setting on', () => {
        expect(
            normalizeLabsSettings(
                labsWithLegacySwitches({ stalkerLocalCatalog: true })
            ).stalkerCatalog
        ).toBe(true);
        expect(
            normalizeLabsSettings(
                labsWithLegacySwitches({
                    stalkerLocalCatalog: true,
                    labs: { sports: true },
                })
            )
        ).toMatchObject({ sports: true, stalkerCatalog: true });
    });

    it('lets the lab itself decide once it has been written', () => {
        expect(
            normalizeLabsSettings(
                labsWithLegacySwitches({
                    stalkerLocalCatalog: true,
                    labs: { stalkerCatalog: false },
                })
            ).stalkerCatalog
        ).toBe(false);
    });

    it('keeps web catch-up on for whoever had the old EPG setting on', () => {
        expect(
            normalizeLabsSettings(
                labsWithLegacySwitches({
                    webXtreamCatchUp: true,
                    stalkerLocalCatalog: true,
                    labs: { webCatchUp: undefined, sports: true },
                })
            )
        ).toMatchObject({
            sports: true,
            stalkerCatalog: true,
            webCatchUp: true,
        });
        expect(
            normalizeLabsSettings(
                labsWithLegacySwitches({
                    webXtreamCatchUp: true,
                    labs: { webCatchUp: false },
                })
            ).webCatchUp
        ).toBe(false);
    });

    it('leaves the lab off without the old setting', () => {
        for (const stored of [{}, { stalkerLocalCatalog: false }]) {
            expect(
                normalizeLabsSettings(labsWithLegacySwitches(stored))
                    .stalkerCatalog
            ).toBe(false);
        }
    });
});

describe('lab registry', () => {
    it('has unique ids, option sections and known requirement fields', () => {
        const ids = LAB_DEFINITIONS.map((lab) => lab.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const lab of LAB_DEFINITIONS) {
            expect(lab.titleKey).toBeTruthy();
            expect(lab.descriptionKey).toBeTruthy();
            // A lab with a route can be opened and named on the rail.
            if (lab.route) {
                expect(lab.openLabelKey).toBeTruthy();
                expect(lab.railLabelKey).toBeTruthy();
            }
            if (lab.optionsSection) {
                expect(lab.optionsNavLabelKey).toBeTruthy();
                expect(lab.normalizeOptions).toBeDefined();
            }
            const checks = lab.requirements.map((item) => item.check);
            expect(new Set(checks).size).toBe(checks.length);
        }
    });

    it('normalizes any registered lab the same way', () => {
        const lab = {
            ...EXPLORE_LAB,
            id: 'sample',
            normalizeOptions: (value: unknown) => ({
                size: (value as { size?: number } | undefined)?.size ?? 1,
            }),
        } as unknown as LabDefinition;
        expect(normalizeLabsSettings({ sample: true }, [lab])).toEqual({
            sample: true,
            sampleOptions: { size: 1 },
        });
        expect(
            normalizeLabsSettings({ sample: 'yes', other: true }, [lab])
        ).toEqual({ sample: false, sampleOptions: { size: 1 } });
    });

    it('leaves web-only labs out of the desktop app', () => {
        const desktop = labsForRuntime(false).map((lab) => lab.id);
        const web = labsForRuntime(true).map((lab) => lab.id);
        expect(desktop).not.toContain('webCatchUp');
        expect(web).toContain('webCatchUp');
        expect(web).toEqual(LAB_DEFINITIONS.map((lab) => lab.id));
    });

    it('reads a lab switch from stored settings of any shape', () => {
        expect(isLabEnabled({ explore: true }, 'explore')).toBe(true);
        expect(isLabEnabled({ explore: 'true' }, 'explore')).toBe(false);
        expect(isLabEnabled(undefined, 'explore')).toBe(false);
        expect(labOptionsKey('explore')).toBe('exploreOptions');
        expect(labCapability('explore')).toBe('lab-explore');
        expect(findLabDefinition('explore')).toBe(EXPLORE_LAB);
    });
});

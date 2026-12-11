import {
    disableDnsHttpsUpgrade,
    type FeatureSwitches,
} from './dns-https-upgrade';

function commandLine(switches: Record<string, string> = {}) {
    const appended: Array<[string, string | undefined]> = [];
    const api: FeatureSwitches = {
        hasSwitch: (name) => name in switches,
        getSwitchValue: (name) => switches[name] ?? '',
        appendSwitch: (name, value) => {
            appended.push([name, value]);
        },
    };
    return { api, appended };
}

describe('disableDnsHttpsUpgrade', () => {
    it('disables the DNS HTTPS record upgrade by default', () => {
        const { api, appended } = commandLine();
        expect(disableDnsHttpsUpgrade(api)).toBe(true);
        expect(appended).toEqual([['disable-features', 'UseDnsHttpsSvcb']]);
    });

    it('keeps features the user already disabled', () => {
        const { api, appended } = commandLine({
            'disable-features': 'Foo, Bar',
        });
        disableDnsHttpsUpgrade(api);
        expect(appended).toEqual([
            ['disable-features', 'Foo,Bar,UseDnsHttpsSvcb'],
        ]);
    });

    it('does nothing when the feature is already disabled', () => {
        const { api, appended } = commandLine({
            'disable-features': 'UseDnsHttpsSvcb',
        });
        expect(disableDnsHttpsUpgrade(api)).toBe(false);
        expect(appended).toEqual([]);
    });

    it('lets an explicit --enable-features win', () => {
        const { api, appended } = commandLine({
            'enable-features': 'UseDnsHttpsSvcb',
        });
        expect(disableDnsHttpsUpgrade(api)).toBe(false);
        expect(appended).toEqual([]);
    });
});

import { FormArray, FormBuilder } from '@angular/forms';
import { Settings, VideoPlayer } from '@iptvnator/shared/interfaces';
import {
    applyEpgUrlsToFormArray,
    createEpgUrlControl,
    createSettingsForm,
    createSettingsFromFormValue,
} from './settings-form.utils';

describe('settings form utils — strip country prefix', () => {
    const formBuilder = new FormBuilder();

    it('defaults portal request pauses on and preserves an explicit opt-out', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        expect(form.get('portalConnectivityGuard')?.value).toBe(true);
        form.patchValue({ portalConnectivityGuard: false });
        expect(
            createSettingsFromFormValue(form, {} as Settings)
                .portalConnectivityGuard
        ).toBe(false);
    });

    it('keeps the couch mode off by default and saves its settings', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        expect(form.get('couchMode')?.value).toBe(false);
        expect(form.get('couchChannelOffset')?.value).toBe(0);
        expect(form.get('couchResumeLastChannel')?.value).toBe(true);
        expect(createSettingsFromFormValue(form, {} as Settings)).toEqual(
            expect.objectContaining({
                couchMode: false,
                couchChannelOffset: 0,
                couchResumeLastChannel: true,
            })
        );

        form.patchValue({
            couchMode: true,
            couchChannelOffset: -1,
            couchResumeLastChannel: false,
        });
        expect(createSettingsFromFormValue(form, {} as Settings)).toEqual(
            expect.objectContaining({
                couchMode: true,
                couchChannelOffset: -1,
                couchResumeLastChannel: false,
            })
        );
    });

    it('falls back to the couch mode defaults for empty values', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        form.patchValue({
            couchMode: null,
            couchChannelOffset: null,
            couchResumeLastChannel: null,
        });

        expect(createSettingsFromFormValue(form, {} as Settings)).toEqual(
            expect.objectContaining({
                couchMode: false,
                couchChannelOffset: 0,
                couchResumeLastChannel: true,
            })
        );
    });

    it('limits the couch mode channel offset to 1000 either way', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        const offset = form.get('couchChannelOffset');

        offset?.setValue(1001);
        expect(offset?.valid).toBe(false);
        offset?.setValue(-1001);
        expect(offset?.valid).toBe(false);
        offset?.setValue(-1000);
        expect(offset?.valid).toBe(true);
    });

    it('asks for a whole number as the couch mode channel offset', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        const offset = form.get('couchChannelOffset');

        offset?.setValue(0.5);
        expect(offset?.valid).toBe(false);
        offset?.setValue(-1.25);
        expect(offset?.valid).toBe(false);
        offset?.setValue(-3);
        expect(offset?.valid).toBe(true);
        offset?.setValue(12);
        expect(offset?.valid).toBe(true);
    });

    it('saves the mini player separately from Labs and keeps it off by default', () => {
        const form = createSettingsForm(formBuilder, true);
        const saved = () => createSettingsFromFormValue(form, {} as Settings);
        expect(saved().miniPlayerEnabled).toBe(false);
        form.patchValue({ miniPlayerEnabled: true });
        expect(saved().miniPlayerEnabled).toBe(true);
        expect(saved().labs).not.toHaveProperty('miniPlayer');
        form.patchValue({ miniPlayerEnabled: false });
        expect(saved().miniPlayerEnabled).toBe(false);
    });

    it('groups movie versions only when switched on', () => {
        const form = createSettingsForm(formBuilder, true);
        const saved = () =>
            createSettingsFromFormValue(form, {} as Settings)
                .groupMovieVersions;
        expect(saved()).toBe(false);
        form.patchValue({ groupMovieVersions: true });
        expect(saved()).toBe(true);
    });

    it('defaults the form control to false', () => {
        const form = createSettingsForm(formBuilder, true);

        expect(form.getRawValue().stripCountryPrefix).toBe(false);
    });

    it('carries an enabled toggle into the settings object', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({ stripCountryPrefix: true });

        const settings = createSettingsFromFormValue(form, {} as Settings);

        expect(settings.stripCountryPrefix).toBe(true);
    });

    it('falls back to false when the form value is missing', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({
            stripCountryPrefix: null as unknown as boolean,
        });

        const settings = createSettingsFromFormValue(form, {} as Settings);

        expect(settings.stripCountryPrefix).toBe(false);
    });
});

describe('settings form utils — startup window mode', () => {
    const formBuilder = new FormBuilder();

    it('defaults the form control to a normal window', () => {
        const form = createSettingsForm(formBuilder, true);

        expect(form.getRawValue().startupWindowMode).toBe('normal');
    });

    it('carries the chosen mode into the settings object', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({ startupWindowMode: 'fullscreen' });

        const settings = createSettingsFromFormValue(form, {} as Settings);

        expect(settings.startupWindowMode).toBe('fullscreen');
    });

    it('collapses a missing or unknown form value to normal', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({
            startupWindowMode: null as unknown as 'normal',
        });
        expect(
            createSettingsFromFormValue(form, {} as Settings).startupWindowMode
        ).toBe('normal');

        form.patchValue({
            startupWindowMode: 'kiosk' as unknown as 'normal',
        });
        expect(
            createSettingsFromFormValue(form, {} as Settings).startupWindowMode
        ).toBe('normal');
    });
});

describe('settings form utils — update channel', () => {
    const formBuilder = new FormBuilder();

    it('defaults the form control to the stable channel', () => {
        const form = createSettingsForm(formBuilder, true);

        expect(form.getRawValue().updateChannel).toBe('stable');
    });

    it('carries the chosen channel into the settings object', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({ updateChannel: 'nightly' });

        expect(
            createSettingsFromFormValue(form, {} as Settings).updateChannel
        ).toBe('nightly');
    });

    it('collapses a missing or unknown channel to stable', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({ updateChannel: null as unknown as 'stable' });
        expect(
            createSettingsFromFormValue(form, {} as Settings).updateChannel
        ).toBe('stable');

        form.patchValue({ updateChannel: 'canary' as unknown as 'stable' });
        expect(
            createSettingsFromFormValue(form, {} as Settings).updateChannel
        ).toBe('stable');
    });
});

describe('settings form utils — EPG display offset', () => {
    const formBuilder = new FormBuilder();

    it('defaults the form control to zero and only exists when EPG is supported', () => {
        expect(
            createSettingsForm(formBuilder, true).getRawValue().epgOffsetMinutes
        ).toBe(0);
        expect(
            'epgOffsetMinutes' in
                createSettingsForm(formBuilder, false).controls
        ).toBe(false);
    });

    it('carries a whole-minute offset into the settings object', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({ epgOffsetMinutes: -90 });

        expect(form.valid).toBe(true);
        expect(
            createSettingsFromFormValue(form, {} as Settings).epgOffsetMinutes
        ).toBe(-90);
    });

    it('rejects blanks, fractions and out-of-range values in the form', () => {
        const form = createSettingsForm(formBuilder, true);
        const control = form.get('epgOffsetMinutes');

        control?.setValue(null);
        expect(control?.valid).toBe(false);
        control?.setValue(15.5);
        expect(control?.valid).toBe(false);
        control?.setValue(721);
        expect(control?.valid).toBe(false);
        control?.setValue(-720);
        expect(control?.valid).toBe(true);
    });

    it('keeps the stored offset when EPG is unsupported and the control is absent', () => {
        const form = createSettingsForm(formBuilder, false);

        expect(
            createSettingsFromFormValue(form, {
                epgOffsetMinutes: 45,
            } as Settings).epgOffsetMinutes
        ).toBe(45);
    });
});

describe('settings form utils — embedded MPV session options', () => {
    const formBuilder = new FormBuilder();

    it('defaults to no extra options and auto-reconnect on', () => {
        const form = createSettingsForm(formBuilder, true);

        expect(form.getRawValue().embeddedMpvExtraOptions).toBe('');
        expect(form.getRawValue().embeddedMpvAutoReconnect).toBe(true);
        expect(form.valid).toBe(true);
    });

    it('rejects forbidden keys and malformed lines in the options field', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({ player: VideoPlayer.EmbeddedMpv });
        const control = form.get('embeddedMpvExtraOptions');

        control?.setValue('hwdec=auto\nvo=null\nnot an option');

        expect(control?.errors).toEqual({
            invalidLines: ['not an option'],
            forbiddenKeys: ['vo'],
        });
        expect(form.valid).toBe(false);

        control?.setValue('hwdec=auto\ncache-secs=30');

        expect(control?.errors).toBeNull();
    });

    it('ignores extra-option errors while another player is selected', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({ player: VideoPlayer.EmbeddedMpv });
        const control = form.get('embeddedMpvExtraOptions');
        control?.setValue('vo=null');
        expect(form.valid).toBe(false);

        form.patchValue({ player: VideoPlayer.VideoJs });

        expect(control?.errors).toBeNull();
        expect(form.valid).toBe(true);

        form.patchValue({ player: VideoPlayer.EmbeddedMpv });

        expect(control?.errors).toEqual({ forbiddenKeys: ['vo'] });
        expect(form.valid).toBe(false);
    });

    it('carries canonical options and the reconnect opt-out into the settings object', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({
            embeddedMpvExtraOptions: ' --hwdec = auto \r\n\ncache-secs=30 ',
            embeddedMpvAutoReconnect: false,
        });

        const settings = createSettingsFromFormValue(form, {} as Settings);

        expect(settings.embeddedMpvExtraOptions).toBe(
            'hwdec=auto\ncache-secs=30'
        );
        expect(settings.embeddedMpvAutoReconnect).toBe(false);
    });

    it('falls back to auto-reconnect on when the form value is missing', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({
            embeddedMpvAutoReconnect: null as unknown as boolean,
        });

        const settings = createSettingsFromFormValue(form, {} as Settings);

        expect(settings.embeddedMpvAutoReconnect).toBe(true);
    });

    it('carries the compatibility mode and treats a missing value as off', () => {
        const form = createSettingsForm(formBuilder, true);
        expect(form.getRawValue().embeddedMpvNativeView).toBe(false);

        form.patchValue({ embeddedMpvNativeView: true });
        expect(
            createSettingsFromFormValue(form, {} as Settings)
                .embeddedMpvNativeView
        ).toBe(true);

        form.patchValue({
            embeddedMpvNativeView: null as unknown as boolean,
        });
        expect(
            createSettingsFromFormValue(form, {} as Settings)
                .embeddedMpvNativeView
        ).toBe(false);
    });

    it('carries the screen-resolution opt-out and treats a missing value as off', () => {
        const form = createSettingsForm(formBuilder, true);
        expect(form.getRawValue().embeddedMpvScreenResolution).toBe(false);

        form.patchValue({ embeddedMpvScreenResolution: true });
        expect(
            createSettingsFromFormValue(form, {} as Settings)
                .embeddedMpvScreenResolution
        ).toBe(true);

        form.patchValue({
            embeddedMpvScreenResolution: null as unknown as boolean,
        });
        expect(
            createSettingsFromFormValue(form, {} as Settings)
                .embeddedMpvScreenResolution
        ).toBe(false);
    });
});

describe('settings form utils — EPG source control', () => {
    it.each([
        'https://epg.example.org/guide.xml.gz',
        '/home/user/epg/guide.xml',
        'C:\\epg\\guide.xml.gz',
        'file:///home/user/epg/guide.xml',
        '',
    ])('accepts %j', (value) => {
        expect(createEpgUrlControl(value).valid).toBe(true);
    });

    it.each(['guide.xml', 'ftp://epg.example.org/guide.xml', 'epg'])(
        'rejects %j',
        (value) => {
            const control = createEpgUrlControl(value);
            expect(control.valid).toBe(false);
            expect(control.errors).toEqual({ epgSourceReference: true });
        }
    );
});

describe('settings form utils — EPG display without XMLTV sources', () => {
    const formBuilder = new FormBuilder();

    it('builds only the display controls where a portal guide is the only guide (browser PWA)', () => {
        const form = createSettingsForm(formBuilder, false, true);

        expect(form.get('epgViewMode')?.value).toBe('timeline');
        expect(form.get('epgOffsetMinutes')?.value).toBe(0);
        expect(form.get('epgUrl')).toBeNull();
        expect(form.get('preferUploadedEpgOverXtream')).toBeNull();
    });

    it('saves the display settings and keeps the stored XMLTV ones', () => {
        const form = createSettingsForm(formBuilder, false, true);
        form.patchValue({ epgViewMode: 'list', epgOffsetMinutes: 60 });

        const settings = createSettingsFromFormValue(form, {
            epgUrl: ['https://example.org/guide.xml'],
            preferUploadedEpgOverXtream: true,
        } as Settings);

        expect(settings.epgViewMode).toBe('list');
        expect(settings.epgOffsetMinutes).toBe(60);
        expect(settings.epgUrl).toEqual(['https://example.org/guide.xml']);
        expect(settings.preferUploadedEpgOverXtream).toBe(true);
    });

    it('keeps hydrated sources disabled so hidden legacy errors cannot block Save', () => {
        const form = createSettingsForm(formBuilder, true);
        form.patchValue({ epgEnabled: false });
        const sources = form.get('epgUrl') as FormArray;
        sources.clear();
        applyEpgUrlsToFormArray(sources, ['legacy-invalid-source']);
        expect(sources.disabled).toBe(true);
        expect(form.valid).toBe(true);
        expect(form.getRawValue().epgUrl).toEqual(['legacy-invalid-source']);
        form.patchValue({ epgEnabled: true });
        expect(sources.enabled).toBe(true);
        expect(form.invalid).toBe(true);
    });

    it('keeps every EPG control where XMLTV sources exist (desktop)', () => {
        const form = createSettingsForm(formBuilder, true);

        expect(form.get('epgUrl')).not.toBeNull();
        expect(form.get('preferUploadedEpgOverXtream')).not.toBeNull();
        expect(form.get('epgViewMode')).not.toBeNull();
        expect(form.get('epgOffsetMinutes')).not.toBeNull();
    });
});

describe('settings form utils — age rating country', () => {
    it('defaults to automatic and saves the selected country without enabling TMDB', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        expect(form.get('ageRatingCountry')?.value).toBe('auto');
        form.patchValue({ ageRatingCountry: 'de' });
        const saved = createSettingsFromFormValue(form, {} as Settings);
        expect(saved.ageRatingCountry).toBe('DE');
        expect(saved.tmdb?.enabled).toBe(false);
    });

    it('normalizes invalid imported countries to automatic', () => {
        const form = createSettingsForm(new FormBuilder(), true);
        form.patchValue({ ageRatingCountry: 'ZZ' });
        expect(
            createSettingsFromFormValue(form, {} as Settings).ageRatingCountry
        ).toBe('auto');
    });
});

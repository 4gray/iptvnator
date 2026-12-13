import { FormControl } from '@angular/forms';
import * as sharedInterfaces from '@iptvnator/shared/interfaces';
import { StalkerSerialPrefill } from './stalker-serial-prefill';

jest.mock('@iptvnator/shared/interfaces', () => {
    const actual = jest.requireActual('@iptvnator/shared/interfaces');
    return {
        ...actual,
        deriveStalkerSerialNumberFromMac: jest.fn(
            actual.deriveStalkerSerialNumberFromMac
        ),
    };
});

describe('StalkerSerialPrefill', () => {
    const controls = (mac: string) => ({
        macAddress: new FormControl<string | null>(mac),
        serialNumber: new FormControl<string | null>(''),
    });

    it('writes the StbEmu serial and exposes the pending prefill', async () => {
        const prefill = new StalkerSerialPrefill();
        const form = controls('00:1a:79:aa:bb:cc');

        const pending = prefill.run(form);
        const tracked = prefill.pending;
        expect(tracked).not.toBeNull();
        await pending;
        await tracked;

        expect(form.serialNumber.value).toBe('3BE6C85E09E11');
        expect(prefill.pending).toBeNull();
    });

    it('keeps only the newest prefill and drops an invalidated one', async () => {
        const prefill = new StalkerSerialPrefill();
        const form = controls('00:1A:79:AA:BB:CC');

        const superseded = prefill.run(form);
        form.macAddress.setValue('00:1A:79:AA:BB:CD');
        const newest = prefill.run(form);
        await Promise.all([superseded, newest]);
        const newestSerial = form.serialNumber.value;
        expect(newestSerial).not.toBe('3BE6C85E09E11');
        expect(newestSerial).toMatch(/^[0-9A-F]{13}$/);

        form.serialNumber.setValue('');
        const invalidated = prefill.run(form);
        prefill.invalidate();
        await invalidated;
        expect(form.serialNumber.value).toBe('');
    });

    it('writes nothing for an invalid MAC', async () => {
        const form = controls('invalid');

        await new StalkerSerialPrefill().run(form);

        expect(form.serialNumber.value).toBe('');
    });

    it('does not leave a failed prefill for the import to await', async () => {
        jest.mocked(
            sharedInterfaces.deriveStalkerSerialNumberFromMac
        ).mockRejectedValueOnce(new Error('synthetic'));
        const prefill = new StalkerSerialPrefill();

        const failed = prefill.run(controls('00:1A:79:AA:BB:CC'));
        const tracked = prefill.pending;
        await expect(failed).rejects.toThrow('synthetic');
        await expect(tracked).resolves.toBeUndefined();
        expect(prefill.pending).toBeNull();

        void prefill.run(controls('00:1A:79:AA:BB:CC'));
        prefill.invalidate();
        expect(prefill.pending).toBeNull();
    });
});

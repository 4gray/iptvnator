import type { FormControl } from '@angular/forms';
import {
    deriveStalkerSerialNumberFromMac,
    normalizeStalkerMacAddress,
} from '@iptvnator/shared/interfaces';

type SerialControls = {
    macAddress: FormControl<string | null>;
    serialNumber: FormControl<string | null>;
};

/**
 * The explicit "serial from MAC" prefill. The portal pins the first serial it
 * sees, so a late digest is discarded once the form was cleared, the MAC
 * changed or the serial was edited — it can never pair one MAC with another
 * MAC's serial — and the import awaits a pending one before it snapshots.
 */
export class StalkerSerialPrefill {
    private generation = 0;
    /**
     * The prefill in flight, if any; `null` keeps the import's timing. It
     * never rejects and clears itself, so a failed digest cannot block Add.
     */
    pending: Promise<void> | null = null;

    run({ macAddress, serialNumber }: SerialControls): Promise<void> {
        const generation = ++this.generation;
        const mac = normalizeStalkerMacAddress(macAddress.value);
        const serialBefore = serialNumber.value;
        const pending = deriveStalkerSerialNumberFromMac(mac).then((serial) => {
            if (
                serial &&
                generation === this.generation &&
                normalizeStalkerMacAddress(macAddress.value) === mac &&
                serialNumber.value === serialBefore
            ) {
                serialNumber.setValue(serial);
            }
        });
        const tracked: Promise<void> = pending
            .catch(() => undefined)
            .then(() => {
                if (this.pending === tracked) this.pending = null;
            });
        this.pending = tracked;
        return pending;
    }

    /** Makes the prefill in flight a no-op (the form was cleared). */
    invalidate(): void {
        this.generation += 1;
        this.pending = null;
    }
}

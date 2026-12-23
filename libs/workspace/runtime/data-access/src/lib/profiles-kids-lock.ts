import { Injectable, effect, inject } from '@angular/core';
import { ParentalLockService } from '@iptvnator/services';
import { sourceConnection } from '@iptvnator/services/source-sync/connection';
import {
    readActiveProfileId,
    readKidsLast,
    writeKidsLast,
} from './profiles-preferences';
import { ProfilesRuntime } from './profiles-runtime';

/**
 * Holds the parental lock on while a kids profile is active, and while this
 * device cannot yet tell who is watching.
 *
 * The device remembers that its last profile was a kids profile
 * (`readKidsLast`), so a slow or offline server, or start-up giving up and
 * holding Default, never opens the library to a child: the lock stays forced
 * until the runtime answers, and for the rest of a session held on Default.
 * A device with no local parental PIN never forces the lock from the
 * remembered flag: a kids profile saved on another device must not trap it.
 * The forced state lives in memory only. The remembered flag is a per-device
 * `localStorage` key and never syncs.
 */
@Injectable({ providedIn: 'root' })
export class ProfilesKidsLock {
    private readonly runtime = inject(ProfilesRuntime);
    private readonly lock = inject(ParentalLockService);
    /** The kids profile this device is in, to lock again when it moves to another. */
    private kidsId: string | null = null;
    /** The last run held the lock on from the remembered flag, not from a kids profile. */
    private rememberedHold = false;

    constructor() {
        effect(() => this.apply());
    }

    private apply(): void {
        const instanceId = sourceConnection()?.instanceId;
        // Everything read here is a signal, so a change of profile, answer or
        // hold runs this again.
        const state = this.runtime.state();
        const held = this.runtime.held();
        const kids =
            this.runtime.enabled() && this.runtime.active()?.kids === true;
        // A parent's PIN for one kids profile does not carry into the next.
        // Nor does an unlock made while a held Default kept the remembered
        // lock on: entering a kids profile from there starts locked too.
        const kidsId = kids ? (this.runtime.active()?.id ?? null) : null;
        const previous = this.kidsId;
        if (kidsId && (previous ? kidsId !== previous : this.rememberedHold))
            this.lock.lock();
        this.kidsId = kidsId;
        if (!instanceId) {
            this.rememberedHold = false;
            this.lock.setForced(false);
            return;
        }
        // Not knowing whether a PIN exists (still reading, or the read failed)
        // keeps the lock forced; only a read that found no PIN releases it,
        // because nobody could unlock.
        const pin = this.runtime.localPin();
        // Only a verified answer from this server is final; offline, a slow
        // check and a start-up held on Default are not. Nor is Default when
        // the PIN could not be read: the kids profile was refused, not left.
        const answered =
            (state === 'ready' || state === 'unsupported') &&
            !held &&
            (kids || pin === 'set' || pin === 'none');
        // The flag follows the profile saved for the next start, which every
        // tab shares, so an adult tab cannot clear it while another tab has
        // saved a kids profile.
        if (answered)
            writeKidsLast(instanceId, kids || this.savedIsKids(instanceId));
        const remembered =
            !answered && readKidsLast(instanceId) && pin !== 'none';
        this.rememberedHold = remembered && !kids;
        this.lock.setForced(kids || remembered);
    }

    /** Whether the profile saved for the next start is a kids profile. */
    private savedIsKids(instanceId: string): boolean {
        const saved = readActiveProfileId(instanceId);
        return (
            this.runtime.enabled() &&
            this.runtime
                .list()
                ?.profiles.some(
                    (profile) => profile.id === saved && profile.kids === true
                ) === true
        );
    }
}

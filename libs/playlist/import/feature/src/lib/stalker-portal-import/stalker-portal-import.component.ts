import {
    afterRenderEffect,
    Component,
    DestroyRef,
    ElementRef,
    inject,
    output,
    signal,
    viewChild,
    ChangeDetectionStrategy,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
    FormControl,
    FormGroup,
    FormsModule,
    ReactiveFormsModule,
    Validators,
} from '@angular/forms';
import { MatIconButton } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { NotificationService } from '@iptvnator/services/notifications';
import { Store } from '@ngrx/store';
import { map } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { PlaylistActions } from '@iptvnator/m3u-state';
import {
    legacyTransformStalkerPortalUrl,
    normalizeStalkerPortalInputUrl,
    parseStalkerDate,
    STALKER_WATCHDOG_DEFAULT_PERIOD_SECONDS,
    StalkerPortalDiscoveryService,
    normalizeStalkerPortalIdentity,
    stalkerSessionFingerprint,
} from '@iptvnator/portal/stalker/data-access';
import {
    createRandomId,
    deriveStalkerDeviceIdsFromMac,
    hasInfomirMacOui,
    isFullStalkerPortalUrl,
    normalizeStalkerMacAddress,
    Playlist,
    type StalkerDerivedDeviceIds,
    validateStalkerMacAddressControl,
} from '@iptvnator/shared/interfaces';
import { PasswordVisibilityToggleDirective } from '@iptvnator/ui/components/password-visibility-toggle';
import {
    stalkerDefaultTitle,
    stalkerPlaylistTitle,
    type StalkerImportFeedback,
    toStalkerImportFeedback,
    toStalkerPlaylistIdentityFields,
} from './stalker-import-identity';
import { StalkerSerialPrefill } from './stalker-serial-prefill';
import { RevealDetailsDirective } from '@iptvnator/ui/components/reveal-details';
import { provideFormFieldDefaults } from '@iptvnator/ui/components/form-field-defaults';

/**
 * A MAC and the device IDs that belong to exactly it. Kept together because
 * the portal binds the pair permanently on first use — a MAC carrying another
 * address's IDs is a device conflict nobody can undo.
 */
interface StalkerSettledIdentity {
    macAddress: string;
    deviceId1: string;
    deviceId2: string;
}

@Component({
    imports: [
        RevealDetailsDirective,
        FormsModule,
        MatCheckboxModule,
        MatFormFieldModule,
        MatIcon,
        MatIconButton,
        MatInputModule,
        PasswordVisibilityToggleDirective,
        ReactiveFormsModule,
        TranslatePipe,
    ],
    selector: 'app-stalker-portal-import',
    providers: [provideFormFieldDefaults()],
    templateUrl: './stalker-portal-import.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './stalker-portal-import.component.scss',
})
export class StalkerPortalImportComponent {
    readonly addClicked = output<void>();
    readonly URL_REGEX = /^https?:\/\/[^ "\s]+$/i;

    readonly form = new FormGroup({
        _id: new FormControl(createRandomId()),
        title: new FormControl(''), // Optional: empty saves the portal host.
        macAddress: new FormControl('', [
            Validators.required,
            validateStalkerMacAddressControl,
        ]),
        serialNumber: new FormControl(''),
        deviceId1: new FormControl(''),
        deviceId2: new FormControl(''),
        signature1: new FormControl(''),
        signature2: new FormControl(''),
        password: new FormControl(''),
        username: new FormControl(''),
        portalUrl: new FormControl('', [
            Validators.required,
            Validators.pattern(this.URL_REGEX),
        ]),
        importDate: new FormControl(new Date().toISOString()),
        userAgent: new FormControl(''),
    });

    private readonly portalDiscovery = inject(StalkerPortalDiscoveryService);
    private readonly destroyRef = inject(DestroyRef);
    private importController: AbortController | null = null;
    private readonly store = inject(Store);
    private readonly notifications = inject(NotificationService);

    readonly isLoading = signal(false);

    /** The title a source gets when the field is left empty. */
    readonly defaultTitle = toSignal(
        this.form.controls.portalUrl.valueChanges.pipe(
            map(stalkerDefaultTitle)
        ),
        { initialValue: '' }
    );

    /**
     * Why the last import was refused, shown under the MAC address the same
     * way the Xtream form shows its connection test. Outcomes that close the
     * dialog (added, added without validation) use a snackbar instead,
     * because an inline message would vanish with the form.
     */
    readonly feedback = signal<StalkerImportFeedback | null>(null);
    private readonly feedbackMessage =
        viewChild<ElementRef<HTMLElement>>('feedbackMessage');
    private readonly passwordToggle = viewChild(
        PasswordVisibilityToggleDirective
    );

    /** Whether the device IDs are being generated from the MAC. */
    readonly derivesDeviceIds = signal(false);

    /** Stamps each derivation so a late one cannot overwrite a newer one. */
    private deriveGeneration = 0;

    private readonly serialPrefill = new StalkerSerialPrefill();

    constructor() {
        this.destroyRef.onDestroy(() => this.cancelPendingImport());
        // Like the Xtream connection test: a message describes the values it
        // was produced for, so any edit makes it stale.
        this.form.valueChanges
            .pipe(takeUntilDestroyed())
            .subscribe(() => this.feedback.set(null));

        // The form is long and Add sits in the dialog footer, so the user is
        // usually scrolled to the credentials when a refusal comes back.
        afterRenderEffect(() => {
            if (this.feedback()) {
                this.feedbackMessage()?.nativeElement.scrollIntoView?.({
                    block: 'nearest',
                });
            }
        });
    }

    get hasAdvancedOptions(): boolean {
        const c = this.form.controls;
        return (
            Boolean(this.feedback()) ||
            [
                c.serialNumber,
                c.deviceId1,
                c.deviceId2,
                c.signature1,
                c.signature2,
                c.username,
                c.password,
            ].some((control) => Boolean(control.value) || control.invalid)
        );
    }

    /**
     * A MAC outside Infomir's range is imported anyway — plenty of resellers
     * disable the check — but the stock portal answers a bare `{status: 1}`
     * for it, so the hint has to say where that dead end comes from.
     */
    get showsForeignOuiHint(): boolean {
        const value = this.form.controls.macAddress.value;
        return (
            Boolean(normalizeStalkerMacAddress(value)) &&
            !hasInfomirMacOui(value)
        );
    }

    /**
     * The toggle is unavailable while an import is running, and while
     * derivation would overwrite a device ID the user entered by hand.
     *
     * Locking it during the import is not cosmetic. `addPlaylist()` snapshots
     * the identity and then hands it to portal discovery, which authenticates
     * with it — so by the time a slow discovery returns, the portal has
     * already pinned those IDs to the MAC. The snapshot is therefore the only
     * correct thing to persist, and unticking mid-flight cannot change that.
     * Leaving the box live would show the fields emptying and imply the
     * opposite.
     */
    get hasManualDeviceIds(): boolean {
        if (this.isLoading()) {
            return true;
        }

        return (
            !this.derivesDeviceIds() &&
            Boolean(
                this.form.controls.deviceId1.value ||
                this.form.controls.deviceId2.value
            )
        );
    }

    /**
     * Rewrites what the user typed into the canonical `00:1A:79:…` form on
     * blur. Only input is normalized: the field shows the exact bytes that
     * will go into the `mac` cookie, so the change is visible and editable
     * rather than something the transport does silently later.
     */
    async onMacAddressBlur(): Promise<void> {
        await this.settleMacAddressIdentity();
    }

    /**
     * Brings the MAC field and the derived device IDs into agreement, and
     * resolves only once they are.
     *
     * Both the blur handler and the submit path go through here. Submitting
     * has to re-run it rather than trust the blur: clicking Add moves focus
     * out of the field, so the blur's `SHA256` is still in flight when Angular
     * invokes the click handler — and a form read at that moment pairs the
     * corrected MAC with the PREVIOUS MAC's device IDs (or with empty ones).
     * The portal pins whatever pair it first receives to that MAC
     * permanently, so there is no recovering from it afterwards. Re-running
     * also covers the case where no blur fired at all.
     */
    private async settleMacAddressIdentity(): Promise<StalkerSettledIdentity> {
        const control = this.form.controls.macAddress;
        const normalized = normalizeStalkerMacAddress(control.value);

        if (normalized && normalized !== control.value) {
            control.setValue(normalized);
        }

        // Read ONCE, before the await. Everything returned below describes
        // this MAC, so a field edit landing while the digest runs cannot
        // produce a snapshot whose device IDs belong to a different address —
        // the pairing the portal would then pin permanently.
        const macAddress = normalized ?? '';

        // Re-derive while the box is ticked: nothing is pinned until the
        // import actually runs, so correcting a typo must correct the ID it
        // would otherwise bind the account to forever.
        const derived = await this.applyDerivedDeviceIds(macAddress);
        // A requested serial prefill must land before the import snapshots
        // the form, or discovery authenticates without it and the portal
        // pins that.
        if (this.serialPrefill.pending) await this.serialPrefill.pending;

        return {
            macAddress,
            deviceId1:
                derived?.deviceId1 ?? this.form.controls.deviceId1.value ?? '',
            deviceId2:
                derived?.deviceId2 ?? this.form.controls.deviceId2.value ?? '',
        };
    }

    /**
     * Fills both device ID fields with the StbEmu / stalker-to-m3u pair
     * (`SHA256(MAC)` and `SHA256(MAC + "stalker")`, which a real box never
     * reports as equal) — or empties them again.
     *
     * The derived values are written into the visible fields and persisted as
     * literal strings, never recomputed at request time. `device_id` is pinned
     * to the MAC by the portal on first use: a value that silently followed a
     * later MAC edit would be refused as a device conflict, and one that
     * silently disappeared would lock the account out for good.
     */
    async toggleDeriveDeviceIds(enabled: boolean): Promise<void> {
        this.derivesDeviceIds.set(enabled);
        const { deviceId1, deviceId2 } = this.form.controls;

        if (!enabled) {
            // Turning it off has to invalidate work already in flight, or the
            // digest started a moment ago lands afterwards and writes the IDs
            // straight back into the fields the user just opted out of —
            // which then reach the portal and get pinned permanently.
            this.invalidatePendingDerivation();
            deviceId1.enable();
            deviceId2.enable();
            this.form.patchValue({ deviceId1: '', deviceId2: '' });
            return;
        }

        deviceId1.disable();
        deviceId2.disable();
        // Through the same single-read path as blur and submit, so the MAC
        // the IDs are derived from is never read twice.
        await this.settleMacAddressIdentity();
    }

    /**
     * Makes every derivation currently in flight a no-op.
     *
     * `applyDerivedDeviceIds` can only check the toggle before it awaits, so
     * anything that stops the user from wanting derived IDs — unticking the
     * box, clearing the form — has to invalidate the outstanding digest here
     * as well. Otherwise it resolves into fields that were deliberately
     * emptied, and the portal pins whatever the import then sends.
     */
    private invalidatePendingDerivation(): void {
        this.deriveGeneration += 1;
    }

    /**
     * Writes the derived pair into the form and returns it, or `null` when
     * derivation is off or the result was superseded before it landed.
     */
    private async applyDerivedDeviceIds(
        macAddress: string
    ): Promise<StalkerDerivedDeviceIds | null> {
        if (!this.derivesDeviceIds()) {
            return null;
        }

        // Two edits in quick succession leave two digests in flight, and
        // nothing guarantees they resolve in the order they were started. The
        // generation stamp discards every completion but the newest, so the
        // fields can never end up holding an older MAC's IDs.
        const generation = ++this.deriveGeneration;
        const derived = await deriveStalkerDeviceIdsFromMac(macAddress);

        if (generation !== this.deriveGeneration) {
            return null;
        }

        this.form.patchValue({
            deviceId1: derived?.deviceId1 ?? '',
            deviceId2: derived?.deviceId2 ?? '',
        });

        return derived;
    }

    /** Explicit prefill only; see `StalkerSerialPrefill`. */
    deriveSerialNumber(): Promise<void> {
        return this.serialPrefill.run(this.form.controls);
    }

    clearForm(): void {
        // Same hazard as unticking the box: a digest still in flight would
        // resolve into the freshly cleared form.
        this.invalidatePendingDerivation();
        this.serialPrefill.invalidate();
        this.derivesDeviceIds.set(false);
        this.feedback.set(null);
        // A cleared form is a fresh entry: the next password starts masked.
        this.passwordToggle()?.hide();
        this.form.controls.deviceId1.enable();
        this.form.controls.deviceId2.enable();
        this.form.reset({
            _id: createRandomId(),
            title: '',
            macAddress: '',
            serialNumber: '',
            deviceId1: '',
            deviceId2: '',
            signature1: '',
            signature2: '',
            password: '',
            username: '',
            portalUrl: '',
            importDate: new Date().toISOString(),
            userAgent: '',
        });
    }

    cancelPendingImport(): void {
        this.importController?.abort();
    }

    async addPlaylist() {
        if (!this.form.valid || this.isLoading()) {
            return;
        }

        this.isLoading.set(true);
        const controller = new AbortController();
        this.importController = controller;
        this.feedback.set(null);
        // The identity is frozen for the duration: an edit made now cannot
        // reach the portal (discovery has the snapshot) and cannot be undone
        // on it either (`get_profile` pins what it was sent), so the fields
        // must not invite one.
        this.form.disable({ emitEvent: false });

        try {
            // Before anything reads the form: clicking Add blurs the MAC
            // field, so a derivation may still be in flight, and the pairing
            // this produces is the one the portal pins forever. The MAC and
            // the device IDs come back TOGETHER from one read — taking them
            // from `getRawValue()` below would let an edit that landed during
            // the digest pair a new MAC with the old MAC's IDs.
            const identity = await this.settleMacAddressIdentity();
            if (controller.signal.aborted) return;
            const macAddress = identity.macAddress;

            // Authoritative for the rest of the import, and deliberately so:
            // discovery below authenticates with exactly these values, and
            // `get_profile` is what makes the portal pin them to the MAC.
            // Re-reading the form after discovery — to pick up an edit made
            // while it was running — would persist device IDs that differ
            // from the ones already pinned, or none at all, and sending
            // nothing after a value was pinned is the permanent lockout. The
            // identity controls are locked while `isLoading()` so the UI
            // cannot suggest otherwise.
            const formValue = this.form.getRawValue();
            const originalUrl = formValue.portalUrl ?? '';
            const stalkerIdentity = normalizeStalkerPortalIdentity({
                serialNumber: formValue.serialNumber ?? undefined,
                deviceId1: identity.deviceId1 || undefined,
                deviceId2: identity.deviceId2 || undefined,
                signature1: formValue.signature1 ?? undefined,
                signature2: formValue.signature2 ?? undefined,
            });

            // Probe candidate endpoints and classify the portal by observed
            // behavior (does it enforce the handshake token?) instead of
            // guessing from the URL shape — the guess persisted broken
            // configurations for canonical `…/server/load.php` portals and
            // rewrote `…/c` to a `portal.php` official Ministra never serves.
            const discovery = await this.portalDiscovery.discover(
                originalUrl,
                macAddress,
                stalkerIdentity,
                {
                    signal: controller.signal,
                    credentials: {
                        username: formValue.username ?? '',
                        password: formValue.password ?? '',
                    },
                }
            );
            if (controller.signal.aborted || this.destroyRef.destroyed) return;

            let portalUrl: string;
            let isFullStalkerPortal: boolean;
            let stalkerToken: string | undefined;
            let stalkerAccountInfo: Playlist['stalkerAccountInfo'] | undefined;
            // The import profile is the only get_profile some portals ever
            // see: later starts reuse the token and skip it, so the cadence
            // it advertises has to be persisted here or the watchdog would
            // stay on the 120 s default forever. Effective values, so stored
            // absence keeps meaning "never profiled".
            let stalkerWatchdogTimeout: number | undefined;
            let stalkerTimeslot: number | undefined;

            if (discovery.status === 'resolved') {
                portalUrl = discovery.portalUrl;
                isFullStalkerPortal = discovery.isFullStalkerPortal;
                stalkerToken = discovery.token;
                if (stalkerToken) {
                    stalkerWatchdogTimeout =
                        discovery.watchdogTimeoutSeconds ??
                        STALKER_WATCHDOG_DEFAULT_PERIOD_SECONDS;
                    stalkerTimeslot = discovery.timeslotSeconds ?? 0;
                }

                if (discovery.accountInfo) {
                    stalkerAccountInfo = {
                        login: discovery.accountInfo.login,
                        expireDate: discovery.accountInfo.expire_date,
                        tariffPlanName: discovery.accountInfo.tariff_plan_name,
                        status: discovery.accountInfo.status,
                    };
                }

                // The raw value may be a date string or an "unlimited"
                // sentinel (-1, "0"), so read it like every other consumer.
                const expiresAt = parseStalkerDate(
                    stalkerAccountInfo?.expireDate
                );
                if (expiresAt) {
                    const expireDate = new Date(expiresAt * 1000);
                    this.notifications.success(
                        'HOME.STALKER_PORTAL.VALIDATED_EXPIRES',
                        { date: expireDate.toLocaleDateString() }
                    );
                }
            } else if (discovery.status === 'auth-rejected') {
                console.error(
                    '[StalkerImport] Authentication failed:',
                    discovery.error
                );
                // The portal explains its own refusals — a demanded login, a
                // rejected one, a device conflict — so relay those words
                // instead of the generic "check URL and MAC".
                this.feedback.set(toStalkerImportFeedback(discovery.error));
                if (discovery.abandonedInFlight) {
                    // The bounded error may arrive while get_profile is still
                    // on the wire. Keep Add and every identity field locked
                    // until it leaves the transport, or an immediate retry
                    // could establish a token that this late attempt revokes.
                    await (discovery.abandonedAuthenticationSettled ??
                        new Promise<void>(() => undefined));
                }
                return;
            } else if (
                isFullStalkerPortalUrl(
                    normalizeStalkerPortalInputUrl(originalUrl) ?? originalUrl
                )
            ) {
                // Unreachable host on a canonical-portal URL shape: the old
                // flow aborted here too (its mandatory handshake could not
                // succeed either).
                this.feedback.set({ key: 'HOME.STALKER_PORTAL.AUTH_FAILED' });
                return;
            } else {
                // Unreachable host on a panel-style URL: import with the
                // legacy guess exactly like before discovery existed, so a
                // temporarily offline panel can still be added. The lazy
                // portal repair re-probes on the first real failure.
                // Normalized first: the legacy suffix rewrites run on the
                // path, so a query/fragment must not hide a trailing `/c`.
                portalUrl = legacyTransformStalkerPortalUrl(
                    normalizeStalkerPortalInputUrl(originalUrl) ?? originalUrl
                );
                isFullStalkerPortal = false;
                this.notifications.info(
                    'HOME.STALKER_PORTAL.ADDED_WITHOUT_VALIDATION'
                );
            }

            const {
                serialNumber: _serialNumber,
                deviceId1: _deviceId1,
                deviceId2: _deviceId2,
                signature1: _signature1,
                signature2: _signature2,
                ...playlistFormValue
            } = formValue;

            const playlist: Playlist = {
                ...playlistFormValue,
                title: stalkerPlaylistTitle(formValue.title, originalUrl),
                // Canonical form, so the stored MAC is the one that was
                // validated against the portal a moment ago.
                macAddress,
                portalUrl,
                isFullStalkerPortal,
                stalkerToken,
                // What this token was negotiated for: endpoint, identity AND
                // credentials. Reuse is refused when any of them no longer
                // matches — and the credentials must be included here, or the
                // first runtime `ensureToken()` would compute a fingerprint
                // WITH them, mismatch this one, and throw away the session
                // the import just established.
                ...(stalkerToken
                    ? {
                          stalkerSessionIdentity: stalkerSessionFingerprint({
                              portalUrl,
                              macAddress,
                              username: formValue.username ?? '',
                              password: formValue.password ?? '',
                              ...toStalkerPlaylistIdentityFields(
                                  stalkerIdentity
                              ),
                          } as Playlist),
                      }
                    : {}),
                stalkerWatchdogTimeout,
                stalkerTimeslot,
                stalkerAccountInfo,
                ...toStalkerPlaylistIdentityFields(stalkerIdentity),
            } as Playlist;

            this.store.dispatch(PlaylistActions.addPlaylist({ playlist }));
            this.addClicked.emit();
        } finally {
            this.form.enable({ emitEvent: false });
            // `enable()` clears the derivation toggle's own lock on the
            // device ID controls, so restore it for a form the user stays on
            // after a refused import.
            if (this.derivesDeviceIds()) {
                this.form.controls.deviceId1.disable({ emitEvent: false });
                this.form.controls.deviceId2.disable({ emitEvent: false });
            }
            this.isLoading.set(false);
        }
    }
}

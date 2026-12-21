import { inject, Injectable } from '@angular/core';
import {
    asStalkerPortalError,
    StalkerCatalogSyncService,
    StalkerPortalDiscoveryService,
    StalkerPortalRepairService,
    StalkerSessionService,
    STALKER_WATCHDOG_DEFAULT_PERIOD_SECONDS,
    stalkerSessionFingerprint,
    type StalkerPortalErrorKind,
} from '@iptvnator/portal/stalker/data-access';
import { StalkerStore } from '@iptvnator/portal/stalker/data-access/store';
import {
    STALKER_PLAYLIST_CONNECTION_EDITOR_STATUS,
    type StalkerPlaylistConnectionEditor,
    type StalkerPlaylistConnectionResult,
    type StalkerResolvedConnectionApplyOptions,
} from '@iptvnator/playlist/shared/ui/stalker-connection-editor';
import {
    normalizeStalkerPortalIdentity,
    type Playlist,
    type PlaylistMeta,
    type PlaylistMetaUpdate,
} from '@iptvnator/shared/interfaces';

const STALKER_EDIT_ERROR_KEY_BY_KIND: Readonly<
    Record<StalkerPortalErrorKind, string>
> = {
    'login-required': 'HOME.STALKER_PORTAL.LOGIN_REQUIRED',
    'login-rejected': 'HOME.STALKER_PORTAL.LOGIN_REJECTED',
    'device-conflict': 'HOME.STALKER_PORTAL.DEVICE_CONFLICT',
    blocked: 'HOME.STALKER_PORTAL.PORTAL_REFUSED',
    'auth-failed': 'HOME.STALKER_PORTAL.AUTH_FAILED',
};

type StalkerEditFence = Awaited<
    ReturnType<StalkerSessionService['beginEditDiscovery']>
>;

@Injectable({ providedIn: 'root' })
export class AppStalkerPlaylistConnectionEditorService implements StalkerPlaylistConnectionEditor {
    private readonly discovery = inject(StalkerPortalDiscoveryService);
    private readonly portalRepair = inject(StalkerPortalRepairService);
    private readonly stalkerSession = inject(StalkerSessionService);
    private readonly stalkerStore = inject(StalkerStore);
    private readonly catalogSync = inject(StalkerCatalogSyncService);
    private readonly editFences = new Map<string, StalkerEditFence>();

    async applyResolvedConnection(
        playlist: PlaylistMetaUpdate,
        options: StalkerResolvedConnectionApplyOptions = {}
    ): Promise<PlaylistMetaUpdate> {
        // Edit discovery is newer and more authoritative than a lazy repair
        // remembered for the previous connection. Applying that override to
        // the resolved row could turn a credential-only A→A edit back into
        // the repair's old A→B result.
        const runtimePlaylist = this.toRuntimePlaylist(playlist);
        const fence =
            this.editFences.get(runtimePlaylist._id) ??
            (await this.beginEditFence(runtimePlaylist));
        try {
            const persistedPlaylist = options.preserveCurrentMetadata
                ? await this.stalkerSession.replaceSessionAfterEdit(
                      runtimePlaylist,
                      fence,
                      options
                  )
                : await this.stalkerSession.replaceSessionAfterEdit(
                      runtimePlaylist,
                      fence
                  );
            this.portalRepair.commitPlaylistEdit(runtimePlaylist._id);
            this.editFences.delete(runtimePlaylist._id);
            await this.dropCatalogCopy(runtimePlaylist._id);

            if (
                this.stalkerStore.currentPlaylist()?._id === runtimePlaylist._id
            ) {
                // The persistence result is the complete row merged by
                // PlaylistsService, so backup-restored playback headers and
                // other metadata absent from the form survive replacement.
                await this.stalkerStore.setCurrentPlaylist(persistedPlaylist);
            }
            return persistedPlaylist;
        } catch (error) {
            this.releaseEditFence(runtimePlaylist._id, fence);
            throw error;
        }
    }

    /**
     * The local catalog copy belongs to the connection that read it: another
     * portal or account has another catalog, and search must not answer
     * from the old one. A failed removal must not undo the saved edit.
     */
    private async dropCatalogCopy(playlistId: string): Promise<void> {
        try {
            await this.catalogSync.remove(playlistId);
        } catch {
            // The copy stays; the saved connection is still the right one.
        }
    }

    async resolveConnection(
        playlist: PlaylistMeta,
        sourcePlaylist: PlaylistMeta = playlist
    ): Promise<StalkerPlaylistConnectionResult> {
        const identity = normalizeStalkerPortalIdentity({
            serialNumber: playlist.stalkerSerialNumber,
            deviceId1: playlist.stalkerDeviceId1,
            deviceId2: playlist.stalkerDeviceId2,
            signature1: playlist.stalkerSignature1,
            signature2: playlist.stalkerSignature2,
        });
        const normalizedPlaylist: PlaylistMetaUpdate = {
            ...playlist,
            stalkerSerialNumber: identity.serialNumber ?? '',
            stalkerDeviceId1: identity.deviceId1 ?? '',
            stalkerDeviceId2: identity.deviceId2 ?? '',
            stalkerSignature1: identity.signature1 ?? '',
            stalkerSignature2: identity.signature2 ?? '',
        };
        const fence = await this.beginEditFence(
            this.toRuntimePlaylist(normalizedPlaylist),
            this.toRuntimePlaylist(sourcePlaylist)
        );
        let outcome: Awaited<
            ReturnType<StalkerPortalDiscoveryService['discover']>
        >;
        try {
            outcome = await this.discovery.discover(
                playlist.portalUrl ?? '',
                playlist.macAddress ?? '',
                identity,
                {
                    credentials: {
                        username: playlist.username ?? '',
                        password: playlist.password ?? '',
                    },
                }
            );
        } catch (error) {
            this.releaseEditFence(playlist._id, fence);
            throw error;
        }

        if (outcome.status === 'unreachable') {
            this.releaseEditFence(playlist._id, fence);
            return {
                status: STALKER_PLAYLIST_CONNECTION_EDITOR_STATUS.UNREACHABLE,
                messageKey: 'HOME.STALKER_PORTAL.EDIT_UNREACHABLE',
            };
        }

        if (outcome.status === 'auth-rejected') {
            if (outcome.abandonedInFlight) {
                this.releaseEditFenceAfterAuthenticationSettles(
                    playlist._id,
                    fence,
                    outcome.abandonedAuthenticationSettled
                );
            } else {
                this.releaseEditFence(playlist._id, fence);
            }
            return {
                status: STALKER_PLAYLIST_CONNECTION_EDITOR_STATUS.AUTH_REJECTED,
                messageKey: authErrorKey(outcome.error),
            };
        }

        const resolvedPlaylist: PlaylistMetaUpdate = {
            ...normalizedPlaylist,
            portalUrl: outcome.portalUrl,
            isFullStalkerPortal: outcome.isFullStalkerPortal,
        };

        if (!outcome.isFullStalkerPortal) {
            return {
                status: STALKER_PLAYLIST_CONNECTION_EDITOR_STATUS.RESOLVED,
                playlist: {
                    ...resolvedPlaylist,
                    stalkerSessionPatch: null,
                },
            };
        }

        if (!outcome.token) {
            this.releaseEditFence(playlist._id, fence);
            return {
                status: STALKER_PLAYLIST_CONNECTION_EDITOR_STATUS.AUTH_REJECTED,
                messageKey: 'HOME.STALKER_PORTAL.AUTH_FAILED',
            };
        }

        return {
            status: STALKER_PLAYLIST_CONNECTION_EDITOR_STATUS.RESOLVED,
            playlist: {
                ...resolvedPlaylist,
                stalkerSessionPatch: {
                    stalkerToken: outcome.token,
                    stalkerSessionIdentity:
                        stalkerSessionFingerprint(resolvedPlaylist),
                    stalkerWatchdogTimeout:
                        outcome.watchdogTimeoutSeconds ??
                        STALKER_WATCHDOG_DEFAULT_PERIOD_SECONDS,
                    stalkerTimeslot: outcome.timeslotSeconds ?? 0,
                    stalkerAccountInfo: outcome.accountInfo
                        ? {
                              login: outcome.accountInfo.login,
                              expireDate: outcome.accountInfo.expire_date,
                              tariffPlanName:
                                  outcome.accountInfo.tariff_plan_name,
                              status: outcome.accountInfo.status,
                          }
                        : undefined,
                },
            },
        };
    }

    private async beginEditFence(
        playlist: Playlist,
        sourcePlaylist: Playlist = playlist
    ): Promise<StalkerEditFence> {
        // Both fences are installed synchronously before either drain is
        // awaited. No new authentication or lazy repair can start while the
        // work that predates this Edit is settling.
        const repairDrain = this.portalRepair.fenceForPlaylistEdit(
            playlist._id
        );
        let fence: StalkerEditFence | undefined;
        try {
            fence = await this.stalkerSession.beginEditDiscovery(
                playlist,
                sourcePlaylist,
                repairDrain
            );
            await repairDrain;
            this.editFences.set(playlist._id, fence);
            return fence;
        } catch (error) {
            if (fence) {
                this.stalkerSession.cancelEditDiscovery(fence);
            }
            this.portalRepair.releasePlaylistEdit(playlist._id);
            throw error;
        }
    }

    private releaseEditFence(
        playlistId: string,
        fence: StalkerEditFence
    ): void {
        if (this.editFences.get(playlistId) === fence) {
            this.editFences.delete(playlistId);
        }
        this.stalkerSession.cancelEditDiscovery(fence);
        this.portalRepair.releasePlaylistEdit(playlistId);
    }

    private releaseEditFenceAfterAuthenticationSettles(
        playlistId: string,
        fence: StalkerEditFence,
        authenticationSettled: Promise<void> | undefined
    ): void {
        // Fail closed if a producer ever reports an abandoned request without
        // its lifetime. Releasing here would let a fresh session authenticate
        // while the old get_profile can still land and invalidate its token.
        if (!authenticationSettled) {
            return;
        }

        void authenticationSettled.then(() => {
            // The dialog may have been closed or a later owner may already
            // have retired this exact reservation. Never release a different
            // edit's counted repair fence from this late continuation.
            if (this.editFences.get(playlistId) === fence) {
                this.releaseEditFence(playlistId, fence);
            }
        });
    }

    private toRuntimePlaylist(update: PlaylistMetaUpdate): Playlist {
        const { stalkerSessionPatch, ...metadata } = update;
        return {
            lastUsage: '',
            ...metadata,
            ...(stalkerSessionPatch !== undefined
                ? {
                      stalkerToken: stalkerSessionPatch?.stalkerToken,
                      stalkerSessionIdentity:
                          stalkerSessionPatch?.stalkerSessionIdentity,
                      stalkerWatchdogTimeout:
                          stalkerSessionPatch?.stalkerWatchdogTimeout,
                      stalkerTimeslot: stalkerSessionPatch?.stalkerTimeslot,
                      stalkerAccountInfo:
                          stalkerSessionPatch?.stalkerAccountInfo,
                  }
                : {}),
        } as Playlist;
    }
}

/** The toast names the kind of rejection; the portal's own text is not shown. */
function authErrorKey(error: unknown): string {
    const portalError = asStalkerPortalError(error);
    return portalError
        ? STALKER_EDIT_ERROR_KEY_BY_KIND[portalError.kind]
        : 'HOME.STALKER_PORTAL.AUTH_FAILED';
}

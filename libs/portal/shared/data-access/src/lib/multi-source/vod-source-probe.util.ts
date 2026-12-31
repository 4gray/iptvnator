import type { StreamProbeService } from '@iptvnator/services/stream-probe';
import type {
    ResolvedPortalPlayback,
    VodSourceProbeResult,
} from '@iptvnator/shared/interfaces';

/**
 * Asks for the stream the way its playlist plays it: a panel that requires
 * its own User-Agent, Referer or Origin refuses a bare request, and calling a
 * working stream unavailable would poison the failover ranking too.
 */
export async function probePlayback(
    probes: Pick<StreamProbeService, 'probe'>,
    playback: ResolvedPortalPlayback
): Promise<VodSourceProbeResult> {
    const headers = playback.headers ?? {};
    const result = await probes.probe(playback.streamUrl, 'HEAD', {
        userAgent: playback.userAgent ?? headers['User-Agent'],
        referer: playback.referer ?? headers['Referer'],
        origin: playback.origin ?? headers['Origin'],
    });
    // The probe cannot send a portal's cookie or token, playback does.
    const refused = result.httpStatus === 401 || result.httpStatus === 403;
    return refused && (headers['Cookie'] || headers['Authorization'])
        ? { status: 'unknown' }
        : result;
}

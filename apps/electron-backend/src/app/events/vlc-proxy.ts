import type { ExternalPlayerArgumentsInput } from '@iptvnator/shared/interfaces';
import { getPlayerProxyUrl } from '../services/proxy-bridge.service';
import {
    buildExternalPlayerSpawnSpec,
    buildPlayerArgsWithCustomArguments,
    type ExternalPlayerLaunchContext,
    type ExternalPlayerSpawnSpec,
} from './external-player-launch-context';

/**
 * Build the VLC launch, pointed at the player proxy when there is one (#153).
 *
 * VLC 3 keeps `--http-proxy` on Windows only, as a full URL: `host:port` is
 * read as a URL without a host. On Linux the option does nothing and VLC reads
 * `http_proxy`. `flatpak-spawn` does not forward the environment, so there the
 * variables go in as options. On macOS VLC knows only the system proxy, so it
 * cannot be pointed at the bridge; the settings page says so.
 */
export function buildVlcSpawnSpec(
    context: ExternalPlayerLaunchContext,
    customArguments: ExternalPlayerArgumentsInput,
    playerArgs: string[],
    platform: NodeJS.Platform = process.platform
): ExternalPlayerSpawnSpec {
    const proxyUrl = getPlayerProxyUrl();
    const spec = buildExternalPlayerSpawnSpec(
        context,
        buildPlayerArgsWithCustomArguments(customArguments, [
            ...(proxyUrl && platform === 'win32'
                ? [`--http-proxy=${proxyUrl}`]
                : []),
            ...playerArgs,
        ])
    );
    if (!proxyUrl || platform !== 'linux') return spec;

    // The libproxy helper VLC asks first uses `https_proxy` for https streams.
    const variables = { http_proxy: proxyUrl, https_proxy: proxyUrl };
    if (context.mode === 'flatpak-host') {
        const options = Object.entries(variables).map(
            ([name, value]) => `--env=${name}=${value}`
        );
        return { ...spec, args: [...options, ...spec.args] };
    }
    return { ...spec, env: { ...process.env, ...variables } };
}

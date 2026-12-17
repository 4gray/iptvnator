import { buildFreshMpvArgs } from './external-player-launch-context';
import {
    DISABLE_EXTERNAL_MPV_HWDEC_ENV,
    EXTERNAL_MPV_HWDEC_ARGUMENT,
    externalMpvHwdecArguments,
    mpvConfigFiles,
    type ExternalMpvHwdecOptions,
} from './external-mpv-hwdec';

const HOME = '/home/tester';
const CONF = `${HOME}/.config/mpv/mpv.conf`;
const ADD = [EXTERNAL_MPV_HWDEC_ARGUMENT];

function withConfig(
    files: Record<string, string>,
    extra: ExternalMpvHwdecOptions = {}
): ExternalMpvHwdecOptions {
    return {
        env: {},
        platform: 'linux',
        homeDir: HOME,
        readFile: (filePath: string) => {
            if (!(filePath in files)) throw new Error('ENOENT');
            return files[filePath];
        },
        pathExists: (filePath: string) => filePath in files,
        ...extra,
    };
}

describe('externalMpvHwdecArguments', () => {
    it('adds auto-safe hwdec when nothing sets hwdec', () => {
        expect(externalMpvHwdecArguments('', withConfig({}))).toEqual(ADD);
        expect(
            externalMpvHwdecArguments(
                '--volume=50',
                withConfig({
                    [CONF]: 'volume=50\n# hwdec=no\nhwdec-codecs=all\n',
                })
            )
        ).toEqual(ADD);
    });

    it.each(['--hwdec=no', '--hwdec', '--no-hwdec', '--hwdec=videotoolbox'])(
        'keeps the user argument %s',
        (argument) => {
            expect(externalMpvHwdecArguments(argument, withConfig({}))).toEqual(
                []
            );
        }
    );

    it.each(['hwdec=no', '  hwdec = no', 'no-hwdec', '--hwdec=no', 'hwdec'])(
        'keeps the mpv.conf line %s',
        (line) => {
            expect(
                externalMpvHwdecArguments(
                    '',
                    withConfig({ [CONF]: `volume=50\n${line}\n` })
                )
            ).toEqual([]);
        }
    );

    it('reads MPV_HOME', () => {
        expect(
            externalMpvHwdecArguments(
                '',
                withConfig(
                    { '/custom/mpv.conf': 'hwdec=no' },
                    { env: { MPV_HOME: '/custom' } }
                )
            )
        ).toEqual([]);
    });

    it('reads only the directory chosen with --config-dir', () => {
        const files = { '/chosen/mpv.conf': 'no-hwdec', [CONF]: 'volume=50' };
        expect(
            externalMpvHwdecArguments('--config-dir=/chosen', withConfig(files))
        ).toEqual([]);
        expect(
            externalMpvHwdecArguments(
                '--config-dir=/elsewhere',
                withConfig({ [CONF]: 'hwdec=no' })
            )
        ).toEqual(ADD);
    });

    it('adds hwdec under --no-config, which reads no mpv.conf', () => {
        expect(
            externalMpvHwdecArguments(
                '--no-config',
                withConfig({ [CONF]: 'hwdec=no' })
            )
        ).toEqual(ADD);
    });

    it('adds nothing under Flatpak, whose host config is out of reach', () => {
        expect(
            externalMpvHwdecArguments('', withConfig({}, { isFlatpak: true }))
        ).toEqual([]);
    });

    it('honours the kill switch', () => {
        expect(
            externalMpvHwdecArguments(
                '',
                withConfig(
                    {},
                    { env: { [DISABLE_EXTERNAL_MPV_HWDEC_ENV]: '1' } }
                )
            )
        ).toEqual([]);
    });
});

describe('externalMpvHwdecArguments on Windows', () => {
    const windows = (
        files: Record<string, string>,
        extra: ExternalMpvHwdecOptions = {}
    ) =>
        withConfig(files, {
            platform: 'win32',
            env: { PATH: 'C:\\Windows;C:\\Tools\\mpv' },
            ...extra,
        });

    it('reads portable_config beside an absolute mpv.exe', () => {
        expect(
            externalMpvHwdecArguments(
                '',
                windows(
                    { 'C:\\mpv\\portable_config\\mpv.conf': 'hwdec=no' },
                    { playerPath: 'C:\\mpv\\mpv.exe' }
                )
            )
        ).toEqual([]);
    });

    it('finds a bare mpv through PATH before reading portable_config', () => {
        const exe = 'C:\\Tools\\mpv\\mpv.exe';
        expect(
            externalMpvHwdecArguments(
                '',
                windows({
                    [exe]: '',
                    'C:\\Tools\\mpv\\portable_config\\mpv.conf': 'no-hwdec',
                })
            )
        ).toEqual([]);
        expect(externalMpvHwdecArguments('', windows({ [exe]: '' }))).toEqual(
            ADD
        );
    });

    it('adds nothing when mpv cannot be located', () => {
        expect(externalMpvHwdecArguments('', windows({}))).toEqual([]);
    });
});

describe('mpvConfigFiles', () => {
    it('follows XDG_CONFIG_HOME on macOS and Linux', () => {
        expect(
            mpvConfigFiles({
                env: { XDG_CONFIG_HOME: '/xdg' },
                platform: 'darwin',
                homeDir: HOME,
            })
        ).toEqual(['/xdg/mpv/mpv.conf', `${HOME}/.mpv/mpv.conf`]);
    });
});

describe('buildFreshMpvArgs hwdec default', () => {
    it('leaves a user hwdec argument as the only one', () => {
        const args = buildFreshMpvArgs('/tmp/mpv.sock', {
            title: 'Live channel',
            customArguments: '--hwdec=no',
        });

        expect(args.some((arg) => arg.startsWith('--hwdec'))).toBe(false);
    });
});

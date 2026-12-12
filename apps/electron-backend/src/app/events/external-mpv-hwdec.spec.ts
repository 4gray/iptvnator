import { buildFreshMpvArgs } from './external-player-launch-context';
import {
    DISABLE_EXTERNAL_MPV_HWDEC_ENV,
    EXTERNAL_MPV_HWDEC_ARGUMENT,
    externalMpvHwdecArguments,
    mpvConfigFiles,
} from './external-mpv-hwdec';

const HOME = '/home/tester';
const CONF = `${HOME}/.config/mpv/mpv.conf`;

function withConfig(files: Record<string, string>) {
    return {
        env: {},
        platform: 'linux' as const,
        homeDir: HOME,
        readFile: (filePath: string) => {
            if (!(filePath in files)) throw new Error('ENOENT');
            return files[filePath];
        },
    };
}

describe('externalMpvHwdecArguments', () => {
    it('adds auto-safe hwdec when nothing sets hwdec', () => {
        expect(externalMpvHwdecArguments('', withConfig({}))).toEqual([
            EXTERNAL_MPV_HWDEC_ARGUMENT,
        ]);
        expect(
            externalMpvHwdecArguments(
                '--volume=50',
                withConfig({ [CONF]: 'volume=50\n# hwdec=no\n' })
            )
        ).toEqual([EXTERNAL_MPV_HWDEC_ARGUMENT]);
    });

    it.each(['--hwdec=no', '--hwdec', '--no-hwdec', '--hwdec=videotoolbox'])(
        'keeps the user argument %s',
        (argument) => {
            expect(externalMpvHwdecArguments(argument, withConfig({}))).toEqual(
                []
            );
        }
    );

    it('keeps a hwdec set in mpv.conf', () => {
        expect(
            externalMpvHwdecArguments(
                '',
                withConfig({ [CONF]: 'volume=50\n  hwdec = no\n' })
            )
        ).toEqual([]);
        expect(
            externalMpvHwdecArguments('', {
                ...withConfig({ '/custom/mpv.conf': 'hwdec=no' }),
                env: { MPV_HOME: '/custom' },
            })
        ).toEqual([]);
    });

    it('honours the kill switch', () => {
        expect(
            externalMpvHwdecArguments('', {
                ...withConfig({}),
                env: { [DISABLE_EXTERNAL_MPV_HWDEC_ENV]: '1' },
            })
        ).toEqual([]);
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

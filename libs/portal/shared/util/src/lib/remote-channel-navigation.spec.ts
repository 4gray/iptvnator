import { ElectronBridgeRemoteControlCommand } from '@iptvnator/shared/interfaces';
import {
    connectRemoteControl,
    REMOTE_CONTROL_RESET_STATUS,
    RemoteChannelDirection,
    RemoteControlBridge,
} from './remote-channel-navigation';

function fakeBridge() {
    let channelListener:
        ((data: { direction: RemoteChannelDirection }) => void) | undefined;
    let commandListener:
        ((command: ElectronBridgeRemoteControlCommand) => void) | undefined;
    const offChannel = jest.fn();
    const offCommand = jest.fn();
    const bridge = {
        onChannelChange: jest.fn((listener) => {
            channelListener = listener;
            return offChannel;
        }),
        onRemoteControlCommand: jest.fn((listener) => {
            commandListener = listener;
            return offCommand;
        }),
        updateRemoteControlStatus: jest.fn(),
    } satisfies RemoteControlBridge;
    return {
        bridge,
        offChannel,
        offCommand,
        channel: (direction: RemoteChannelDirection) =>
            channelListener?.({ direction }),
        command: (command: ElectronBridgeRemoteControlCommand) =>
            commandListener?.(command),
    };
}

describe('connectRemoteControl', () => {
    it('forwards channel changes and commands to the live surface', () => {
        const remote = fakeBridge();
        const channelChange = jest.fn();
        const command = jest.fn();

        connectRemoteControl(remote.bridge, { channelChange, command });
        remote.channel('down');
        remote.command({ type: 'channel-select-number', number: 7 });

        expect(channelChange).toHaveBeenCalledWith('down');
        expect(command).toHaveBeenCalledWith({
            type: 'channel-select-number',
            number: 7,
        });
    });

    it('unsubscribes both and publishes the reset snapshot on disconnect', () => {
        const remote = fakeBridge();

        connectRemoteControl(remote.bridge, {
            channelChange: jest.fn(),
            command: jest.fn(),
        })();

        expect(remote.offChannel).toHaveBeenCalledTimes(1);
        expect(remote.offCommand).toHaveBeenCalledTimes(1);
        expect(remote.bridge.updateRemoteControlStatus).toHaveBeenCalledWith(
            REMOTE_CONTROL_RESET_STATUS
        );
    });

    it('tolerates a bridge without unsubscribe functions or status updates', () => {
        const bridge: RemoteControlBridge = {
            onChannelChange: () => undefined as unknown as () => void,
        };

        expect(() =>
            connectRemoteControl(bridge, {
                channelChange: jest.fn(),
                command: jest.fn(),
            })()
        ).not.toThrow();
    });

    it('connects nothing without a bridge', () => {
        expect(() =>
            connectRemoteControl(undefined, {
                channelChange: jest.fn(),
                command: jest.fn(),
            })()
        ).not.toThrow();
    });
});

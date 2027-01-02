package org.tvshell.iptvnator.ui;

import android.util.Log;

import org.tvshell.iptvnator.ShellApp;
import org.tvshell.iptvnator.backend.Json;

import java.util.List;
import java.util.Map;

/** Dispatches messages from the trusted main frame on the UI thread. */
final class TvShellBridge {
    private final MainActivity activity;

    TvShellBridge(MainActivity activity) {
        this.activity = activity;
    }

    void receive(String message) {
        if (message == null || message.length() > 64 * 1024) return;
        Object parsed;
        try {
            parsed = Json.parse(message);
        } catch (Json.JsonException | NumberFormatException ignored) {
            return;
        }
        if (!(parsed instanceof List<?>)) return;
        List<?> args = (List<?>) parsed;
        String command = stringAt(args, 0);
        if (command == null) return;
        switch (command) {
            case "onReady":
                Log.i(ShellApp.TAG, "web app ready");
                activity.onWebAppReady();
                break;
            case "playNative":
                if (args.size() == 3) {
                    String id = stringAt(args, 1);
                    if (id != null && id.matches("[a-f0-9-]{36}")) activity.playNative(id, args.get(2));
                }
                break;
            case "requestNativePlaybackCheckpoints":
                activity.deliverNativePlaybackCheckpoint();
                break;
            case "acknowledgeNativePlaybackCheckpoint":
                String checkpointId = stringAt(args, 1);
                if (checkpointId != null) activity.acknowledgeNativePlaybackCheckpoint(checkpointId);
                break;
            case "finishNative":
                String finishingId = stringAt(args, 1);
                if (finishingId != null) activity.finishNative(finishingId);
                break;
            case "stopNative":
                String playbackId = stringAt(args, 1);
                if (playbackId != null) activity.stopNative(playbackId);
                break;
            case "nativeBounds":
                // ['nativeBounds', id, [x, y, width, height, viewportWidth, pageColor]]
                if (args.size() == 3 && stringAt(args, 1) != null && args.get(2) instanceof List<?>)
                    activity.setNativeBounds(stringAt(args, 1), (List<?>) args.get(2));
                break;
            case "nativeFullscreen":
                if (args.size() == 3 && stringAt(args, 1) != null && args.get(2) instanceof Boolean)
                    activity.setNativeFullscreen(stringAt(args, 1), (Boolean) args.get(2));
                break;
            case "checkExternalPlayback":
                String checkId = stringAt(args, 1);
                String checkUrl = stringAt(args, 2);
                if (checkId != null && checkId.matches("[a-f0-9-]{36}") && checkUrl != null)
                    activity.checkExternalPlayback(checkId, checkUrl);
                break;
            case "chooseExternalPlayback":
                String stream = stringAt(args, 1);
                String label = stringAt(args, 2);
                if (stream != null && label != null) {
                    // ['chooseExternalPlayback', url, title, id, {checkpoint}, resumeMs] resumes a
                    // tracked configured player instead of opening the chooser.
                    if (args.size() == 6 && stringAt(args, 3) != null
                        && args.get(4) instanceof Map<?, ?> && args.get(5) instanceof Number) {
                        activity.chooseExternalPlayback(stream, label, stringAt(args, 3), args.get(4),
                            ((Number) args.get(5)).longValue());
                    } else {
                        activity.chooseExternalPlayback(stream, label);
                    }
                }
                break;
            case "openExternal":
            case "onUrlCopied":
            case "onPlaybackError":
                String url = stringAt(args, 1);
                String title = stringAt(args, 2);
                if (url == null || title == null) return;
                if (command.equals("openExternal")) {
                    // ['openExternal', url, title, id, {checkpoint}, resumeMs] resumes a tracked player.
                    if (args.size() == 6 && stringAt(args, 3) != null
                        && args.get(4) instanceof Map<?, ?> && args.get(5) instanceof Number) {
                        activity.openExternal(url, title, stringAt(args, 3), args.get(4),
                            ((Number) args.get(5)).longValue());
                    } else {
                        activity.openExternal(url, title);
                    }
                } else {
                    activity.offerExternal(url, title, command.equals("onPlaybackError"));
                }
                break;
            case "setKeepScreenOn":
                if (args.size() > 1 && args.get(1) instanceof Boolean) {
                    activity.setKeepScreenOn((Boolean) args.get(1));
                }
                break;
            case "exitApp":
                activity.finishAffinity();
                break;
            case "showExitHint":
                activity.showExitHint();
                break;
            case "toast":
                String text = stringAt(args, 1);
                if (text != null) activity.toast(text);
                break;
            case "showKeyboard":
                activity.showKeyboard();
                break;
            case "openSettings":
                if (args.size() == 1) activity.openSettings();
                else if (args.size() == 2) activity.openSettingsSection(stringAt(args, 1));
                break;
            case "scanLibraryQr":
                if (args.size() == 1) activity.scanLibraryQr();
                break;
            case "inviteAccessDevice":
                if (args.size() == 1) activity.inviteAccessDevice();
                break;
            case "disconnectLibrary":
                if (args.size() == 1) activity.disconnectLibrary();
                break;
            case "removeLibraryPairing":
                if (args.size() == 1) activity.removeLibraryPairing();
                break;
            case "pairLibrary":
                if (args.size() == 3) activity.pairLibrary(stringAt(args, 1), stringAt(args, 2));
                break;
            case "connectNasLibrary":
                if (args.size() == 3 && args.get(2) instanceof Boolean)
                    activity.connectNasLibrary(stringAt(args, 1), (Boolean) args.get(2));
                break;
            case "connectLibrary":
                if (args.size() == 2) activity.connectLibrary(stringAt(args, 1));
                break;
        }
    }

    private static String stringAt(List<?> args, int index) {
        return index < args.size() && args.get(index) instanceof String ? (String) args.get(index) : null;
    }
}

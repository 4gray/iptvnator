package org.tvshell.iptvnator.ui;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.util.Log;
import android.widget.Toast;

import org.tvshell.iptvnator.R;
import org.tvshell.iptvnator.ShellApp;
import org.tvshell.iptvnator.backend.DiagnosticRedactor;

import java.util.ArrayList;
import java.util.List;

/** Hands a stream URL to an installed video player (VLC, Kodi, MX Player, ...). */
public final class ExternalPlayer {

    public static final class Candidate {
        public final String packageName;
        public final String label;

        Candidate(String packageName, String label) {
            this.packageName = packageName;
            this.label = label;
        }
    }

    private ExternalPlayer() {
    }

    /** Players that return a playback position when launched for a result. */
    private static final String VLC = "org.videolan.vlc";
    private static final String MX_FREE = "com.mxtech.videoplayer.ad";
    private static final String MX_PRO = "com.mxtech.videoplayer.pro";
    private static final String JUST_PLAYER = "com.brouken.player";

    /** Intent extras travel through a binder transaction with a hard size limit. */
    private static final int MAX_TITLE_LENGTH = 256;

    private static Intent viewIntent(String url, String title) {
        if (title != null && title.length() > MAX_TITLE_LENGTH) title = title.substring(0, MAX_TITLE_LENGTH);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(Uri.parse(url), "video/*");
        intent.putExtra(Intent.EXTRA_TITLE, title);
        intent.putExtra("title", title);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return intent;
    }

    /** Installed apps able to play a network video stream. */
    public static List<Candidate> installedPlayers(Context context) {
        List<Candidate> out = new ArrayList<Candidate>();
        PackageManager pm = context.getPackageManager();
        Intent probe = viewIntent("http://example.com/stream.m3u8", "probe");
        List<ResolveInfo> infos = pm.queryIntentActivities(probe, 0);
        for (ResolveInfo info : infos) {
            if (info.activityInfo == null) continue;
            String pkg = info.activityInfo.packageName;
            if (pkg.equals(context.getPackageName())) continue;
            boolean seen = false;
            for (Candidate c : out) {
                if (c.packageName.equals(pkg)) {
                    seen = true;
                    break;
                }
            }
            if (seen) continue;
            CharSequence label = info.loadLabel(pm);
            out.add(new Candidate(pkg, label == null ? pkg : label.toString()));
        }
        return out;
    }

    private static Intent recoveryIntent(String url, String title) {
        Uri uri = Uri.parse(url);
        if (!("http".equals(uri.getScheme()) || "https".equals(uri.getScheme()))
            || uri.getHost() == null || uri.getHost().isEmpty() || uri.getUserInfo() != null) return null;
        return viewIntent(url, title);
    }

    private static boolean hasHandler(Context context, Intent intent) {
        if (intent == null) return false;
        return context.getPackageManager().queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
            .stream().anyMatch(info -> info.activityInfo != null && info.activityInfo.exported
                && !context.getPackageName().equals(info.activityInfo.packageName));
    }

    static boolean canChoose(Context context, String url) {
        return hasHandler(context, recoveryIntent(url, null));
    }

    static void choose(Context context, String url, String title) {
        Intent intent = recoveryIntent(url, title);
        try {
            if (hasHandler(context, intent)) {
                Intent chooser = Intent.createChooser(intent, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    chooser.putExtra(Intent.EXTRA_AUTO_LAUNCH_SINGLE_CHOICE, false);
                }
                context.startActivity(chooser);
                return;
            }
        } catch (RuntimeException ignored) {
            Log.w(ShellApp.TAG, "external player chooser launch failed");
        }
        Toast.makeText(context, R.string.no_external_player, Toast.LENGTH_LONG).show();
    }

    /** @return true when a player was launched. */
    public static boolean open(Context context, String url, String title, String preferredPackage) {
        Intent intent = viewIntent(url, title == null ? "" : title);
        if (preferredPackage != null && !preferredPackage.isEmpty()) intent.setPackage(preferredPackage);
        try {
            context.startActivity(intent);
            return true;
        } catch (RuntimeException e) {
            // ActivityNotFoundException, but also SecurityException (the player's activity is no
            // longer exported) or a too-large transaction: none of them may take the shell down.
            Log.w(ShellApp.TAG, "external player launch failed: " + DiagnosticRedactor.redact(e.toString()));
            if (preferredPackage != null && !preferredPackage.isEmpty()) {
                // The preferred app is gone or refuses: fall back to the system chooser.
                intent.setPackage(null);
                try {
                    context.startActivity(intent);
                    return true;
                } catch (RuntimeException ignored) {
                    // handled below
                }
            }
            Toast.makeText(context, R.string.no_external_player, Toast.LENGTH_LONG).show();
            return false;
        }
    }

    /** True when this player reports its final position back through onActivityResult. */
    static boolean tracksResult(String preferredPackage) {
        return VLC.equals(preferredPackage) || MX_FREE.equals(preferredPackage)
            || MX_PRO.equals(preferredPackage) || JUST_PLAYER.equals(preferredPackage);
    }

    /** A for-result launch intent for a position-reporting player, or null when it cannot be built. */
    private static Intent resultIntent(String url, String title, String preferredPackage, long resumeMs) {
        if (!tracksResult(preferredPackage)) return null;
        Uri uri = Uri.parse(url);
        if (!("http".equals(uri.getScheme()) || "https".equals(uri.getScheme()))
            || uri.getHost() == null || uri.getHost().isEmpty() || uri.getUserInfo() != null) return null;
        if (title != null && title.length() > MAX_TITLE_LENGTH) title = title.substring(0, MAX_TITLE_LENGTH);
        // A for-result launch cannot carry FLAG_ACTIVITY_NEW_TASK: the result would never return.
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "video/*");
        intent.setPackage(preferredPackage);
        intent.putExtra(Intent.EXTRA_TITLE, title);
        intent.putExtra("title", title);
        if (VLC.equals(preferredPackage)) {
            // VLC reads a long millisecond position and reports extra_position/extra_duration back.
            if (resumeMs > 0) {
                intent.putExtra("from_start", false);
                intent.putExtra("position", resumeMs);
            }
        } else {
            // MX Player and Just Player read an int millisecond position and need return_result.
            intent.putExtra("return_result", true);
            if (resumeMs > 0 && resumeMs <= Integer.MAX_VALUE) intent.putExtra("position", (int) resumeMs);
        }
        return intent;
    }

    /**
     * Launch a position-reporting player for a result.
     *
     * @return true when the player was launched for a result; false means the caller should fall
     *     back to {@link #open}.
     */
    static boolean openForResult(Activity activity, String url, String title, String preferredPackage,
                                 long resumeMs, int requestCode) {
        Intent intent = resultIntent(url, title == null ? "" : title, preferredPackage, resumeMs);
        if (intent == null) return false;
        try {
            activity.startActivityForResult(intent, requestCode);
            return true;
        } catch (RuntimeException e) {
            // The player is gone or refuses the for-result launch: let the caller launch it plainly.
            Log.w(ShellApp.TAG, "external player for-result launch failed: " + DiagnosticRedactor.redact(e.toString()));
            return false;
        }
    }

    /**
     * Normalise a player's own result extras into the position/duration/savedAt shape the native
     * checkpoint store already reads. Positions are milliseconds.
     */
    static Intent normalizeResult(String preferredPackage, Intent data) {
        long position = 0;
        long duration = 0;
        boolean ended = false;
        if (data != null) {
            if (VLC.equals(preferredPackage)) {
                position = data.getLongExtra("extra_position", 0);
                duration = data.getLongExtra("extra_duration", 0);
            } else {
                position = data.getIntExtra("position", 0);
                duration = data.getIntExtra("duration", 0);
                ended = "playback_completion".equals(data.getStringExtra("end_by"));
            }
        }
        // A completed stream resumes at its end so the item is marked watched, not mid-way.
        if (ended && duration > 0) position = duration;
        Intent result = new Intent();
        result.putExtra("position", position < 0 ? 0 : position);
        result.putExtra("duration", duration < 0 ? 0 : duration);
        result.putExtra("savedAt", System.currentTimeMillis());
        return result;
    }
}

package org.tvshell.iptvnator.ui;

import android.app.Activity;
import android.graphics.Insets;
import android.os.Build;
import android.view.View;
import android.view.WindowInsets;

/**
 * Keeps handheld controls clear of system UI while the window draws edge to edge, and keeps
 * the focused field above the on-screen keyboard in both layouts.
 */
final class TouchWindowInsets {
    private final Activity activity;
    private final View content;
    private boolean active;

    TouchWindowInsets(Activity activity, View content) {
        this.activity = activity;
        this.content = content;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            content.setOnApplyWindowInsetsListener((view, windowInsets) -> {
                // The TV layout keeps the system's fitting, but adjustPan alone leaves fields under the
                // keyboard: the window pans for the WebView as a whole, not for the field inside it, and
                // Google TV's keyboard panel covers the lower half of the screen. Lifting the content
                // above the keyboard shrinks the page's viewport, so the focused field scrolls into view.
                Insets safe = active ? windowInsets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime())
                    : Insets.of(0, 0, 0, windowInsets.getInsets(WindowInsets.Type.ime()).bottom);
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return windowInsets;
            });
        }
    }

    void setActive(boolean active) {
        if (this.active == active) return;
        this.active = active;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            activity.getWindow().setDecorFitsSystemWindows(!active);
            if (!active) content.setPadding(0, 0, 0, 0);
            content.requestApplyInsets();
        }
    }
}

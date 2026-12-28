package org.tvshell.iptvnator.ui;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.widget.Toast;
import org.json.JSONObject;
import org.tvshell.iptvnator.Prefs;
import org.tvshell.iptvnator.R;

/** The browser returns only the TV code; its PKCE verifier stays on the TV. */
final class TvOAuthCompletion {
    static final String CALLBACK = "org.tvshell.iptvnator://oauth/callback";
    static final String PENDING = "tv-oauth:pending";

    static void remember(Activity activity, HostedAccessSession session, String state) throws Exception {
        new PairedCredentialStore(activity).saveRecord(PENDING, new JSONObject()
            .put("origin", session.origin).put("instanceId", session.instance).put("pairingId", session.pairingIdentity())
            .put("state", state).put("expiresAt", System.currentTimeMillis() + 300000));
    }

    static boolean matches(Uri uri) {
        return uri != null && uri.getUserInfo() == null && uri.getFragment() == null
            && CALLBACK.equals(uri.buildUpon().clearQuery().fragment(null).build().toString());
    }

    static boolean belongsToPendingTv(Uri uri, JSONObject pending) {
        return matches(uri) && pending != null
            && pending.optString("state").equals(uri.getQueryParameter("state"));
    }

    static boolean valid(Uri uri, JSONObject pending, String currentOrigin, long now) {
        if (!matches(uri) || pending == null || uri.getQueryParameters("state").size() != 1
            || !currentOrigin.equals(pending.optString("origin")) || pending.optLong("expiresAt") <= now)
            return false;
        String state = uri.getQueryParameter("state");
        String code = uri.getQueryParameter("code");
        return PairingLink.opaqueId(state) && state.equals(pending.optString("state"))
            && uri.getQueryParameters("code").size() == 1 && code != null && !code.isEmpty()
            && code.length() <= 8192 && uri.getQueryParameters("error").isEmpty();
    }

    static boolean handle(Activity activity, Intent intent) {
        Uri uri = intent.getData();
        if (!Intent.ACTION_VIEW.equals(intent.getAction()) || !matches(uri)) return false;
        PairedCredentialStore store = new PairedCredentialStore(activity);
        String encrypted = store.encryptedRecord(PENDING);
        JSONObject pending = store.decrypt(PENDING, encrypted);
        if (!belongsToPendingTv(uri, pending)) return false;
        String origin = new Prefs(activity).hostedOrigin();
        if (!valid(uri, pending, origin, System.currentTimeMillis())) {
            Toast.makeText(activity, R.string.scan_tv_stale, Toast.LENGTH_LONG).show();
            return true;
        }
        HostedAccessSession session = HostedAccessSession.load(activity, origin);
        if (session == null || !session.instance.equals(pending.optString("instanceId")) || !session.pairingIdentity().equals(pending.optString("pairingId"))) {
            Toast.makeText(activity, R.string.scan_tv_unpaired, Toast.LENGTH_LONG).show();
            return true;
        }
        String state = uri.getQueryParameter("state");
        String code = uri.getQueryParameter("code");
        new Thread(() -> {
            try {
                session.completeTvOAuth(state, code);
                store.removeIfCurrent(PENDING, saved -> encrypted.equals(saved));
                activity.runOnUiThread(() -> Toast.makeText(activity, R.string.scan_tv_success, Toast.LENGTH_LONG).show());
            } catch (Exception failure) {
                activity.runOnUiThread(() -> Toast.makeText(activity, R.string.scan_tv_failed, Toast.LENGTH_LONG).show());
            }
        }, "tv-oauth-complete").start();
        return true;
    }
}

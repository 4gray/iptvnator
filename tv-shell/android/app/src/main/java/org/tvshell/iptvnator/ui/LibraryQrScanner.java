package org.tvshell.iptvnator.ui;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.widget.Toast;
import android.net.Uri;

import com.google.zxing.integration.android.IntentIntegrator;
import com.google.zxing.integration.android.IntentResult;

import org.json.JSONObject;
import org.tvshell.iptvnator.Prefs;
import org.tvshell.iptvnator.R;

/** Handles both registration invitations and approval codes from the phone camera. */
final class LibraryQrScanner {
    private final Activity activity;
    private final Prefs prefs;
    private final HostedPairingFlow pairing;
    private final PairingAttempts scanAttempts = new PairingAttempts();
    private AlertDialog scanDialog;
    private boolean scanning;

    LibraryQrScanner(Activity activity, Prefs prefs, HostedPairingFlow pairing) {
        this.activity = activity;
        this.prefs = prefs;
        this.pairing = pairing;
    }

    static boolean available(Activity activity) {
        return !Prefs.isTvDevice(activity)
            && activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY);
    }

    void open() {
        if (scanning || !available(activity)) return;
        HostedPairingFlow.cancelAccessSignIn(activity);
        cancel();
        pairing.cancel();
        scanning = true;
        try {
            new IntentIntegrator(activity).setCaptureActivity(LibraryQrActivity.class)
                .setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
                .setPrompt(activity.getString(R.string.scan_qr_prompt)).setBeepEnabled(false)
                .setOrientationLocked(false).initiateScan();
        } catch (ActivityNotFoundException | SecurityException e) {
            scanning = false;
            scanMessage(R.string.scan_qr_unavailable);
        }
    }

    boolean onActivityResult(int requestCode, int resultCode, Intent data) {
        IntentResult scan = IntentIntegrator.parseActivityResult(requestCode, resultCode, data);
        if (scan == null) return false;
        scanning = false;
        String contents = scan.getContents();
        if (contents == null) return true;
        if (tryCloudflareTv(contents)) return true;
        PairingLink invite = PairingLink.scannedInvite(contents);
        if (invite != null) {
            pairing.confirmInvite(invite);
            return true;
        }
        if (activity instanceof MainActivity && ((MainActivity) activity).connectScannedLibrary(contents)) return true;
        if (activity instanceof SettingsActivity && MainActivity.openScannedCloudflareLibrary(activity, contents)) return true;
        if (!PairingLink.isApprovalCode(contents)) { scanMessage(R.string.scan_qr_invalid); return true; }
        String origin = prefs.hostedOrigin();
        PairedCredentialStore credentials = new PairedCredentialStore(activity);
        if (origin.isEmpty() || !credentials.contains(origin)) { scanMessage(R.string.scan_tv_unpaired); return true; }
        String claim = PairingLink.approvalClaim(contents, origin);
        if (claim == null) { scanMessage(R.string.scan_tv_invalid); return true; }
        final long attempt = scanAttempts.begin();
        new Thread(() -> {
            try {
                String instance = new PairingClient(origin).instance();
                String token = credentials.read(origin, instance);
                if (token == null) { activity.runOnUiThread(() -> scanMessage(attempt, origin, R.string.scan_tv_unpaired)); return; }
                if (!scanActive(attempt, origin)) return;
                String body = new JSONObject().put("claimId", claim).toString();
                JSONObject details = new JSONObject(PairingTransport.request(origin, "/api/v1/device-pairing/device-request", body, token));
                String name = details.optString("name", "");
                String code = details.optString("confirmationCode", "");
                if (name.isEmpty() || name.length() > 200 || !code.matches("[0-9]{6}")) throw new IllegalArgumentException();
                activity.runOnUiThread(() -> {
                    if (!scanActive(attempt, origin)) return;
                    scanDialog = new AlertDialog.Builder(activity).setTitle(R.string.scan_tv_approve)
                        .setMessage(HostedPairingFlow.emphasizeCode(activity.getString(R.string.scan_tv_compare, name, code), code))
                        .setPositiveButton(R.string.scan_tv_approve, (d, w) -> approveTv(attempt, origin, instance, claim))
                        .setNegativeButton(R.string.external_prompt_cancel, null).show();
                });
            } catch (Exception e) { activity.runOnUiThread(() -> scanMessage(attempt, origin, scanError(e))); }
        }, "tv-approval-details").start();
        return true;
    }

    boolean openTvPairingLink(String contents) {
        cancel();
        pairing.cancel();
        return tryCloudflareTv(contents);
    }

    private boolean tryCloudflareTv(String contents) {
        Uri link = Uri.parse(contents);
        if (!"/approve-tv".equals(link.getEncodedPath())) return false;
        String origin = prefs.hostedOrigin();
        if (!origin.startsWith("https://") || !HostedOrigin.sameOrigin(origin, contents)
            || link.getUserInfo() != null || link.getEncodedQuery() != null
            || link.getEncodedFragment() == null || contents.length() > 8192) {
            scanMessage(R.string.scan_tv_invalid);
            return true;
        }

        String state = link.getEncodedFragment();
        if (!PairingLink.opaqueId(state)) {
            scanMessage(R.string.scan_tv_invalid);
            return true;
        }
        HostedAccessSession session = HostedAccessSession.load(activity, origin);
        if (session == null) { scanMessage(R.string.scan_tv_unpaired); return true; }
        long attempt = scanAttempts.begin();
        new Thread(() -> {
            try {
                Uri authorization = Uri.parse(session.tvOAuthRequest(state).getString("authorize"));
                if (!validTvAuthorization(origin, state, authorization)
                    || !session.acceptsTvAuthorization(authorization.toString())) {
                    activity.runOnUiThread(() -> scanMessage(attempt, origin, R.string.scan_tv_invalid));
                    return;
                }
                activity.runOnUiThread(() -> {
                    if (scanActive(attempt, origin))
                        confirmCloudflareTv(attempt, session, state, authorization);
                });
            } catch (Exception e) {
                activity.runOnUiThread(() -> scanMessage(attempt, origin, scanError(e)));
            }
        }, "tv-approval-request").start();
        return true;
    }

    private static boolean validTvAuthorization(String origin, String state, Uri authorization) {
        String host = authorization.getHost();
        String callback = origin + "/api/v1/device-pairing/tv-oauth/callback";
        boolean team = host != null && host.matches("[a-z0-9-]+[.]cloudflareaccess[.]com")
            && authorization.getPort() == -1;
        return "https".equals(authorization.getScheme()) && authorization.getUserInfo() == null
            && authorization.getFragment() == null
            && (team || HostedOrigin.sameOrigin(origin, authorization.toString()))
            && hasQueryValue(authorization, "state", state)
            && hasQueryValue(authorization, "resource", origin)
            && (hasQueryValue(authorization, "redirect_uri", callback)
                || hasQueryValue(authorization, "redirect_uri", TvOAuthCompletion.CALLBACK))
            && hasQueryValue(authorization, "response_type", "code")
            && hasQueryValue(authorization, "code_challenge_method", "S256");
    }

    private void confirmCloudflareTv(long attempt, HostedAccessSession session, String state, Uri authorization) {
        scanDialog = new AlertDialog.Builder(activity).setTitle(R.string.scan_tv_approve)
            .setMessage(activity.getString(R.string.scan_tv_confirm_host, session.origin))
            .setPositiveButton(R.string.scan_tv_approve, (dialog, button) ->
                new Thread(() -> approveCloudflareTv(attempt, session, state, authorization),
                    "cloudflare-tv-approval").start())
            .setNegativeButton(R.string.external_prompt_cancel, null).show();
    }

    private static boolean hasQueryValue(Uri uri, String key, String value) {
        return uri.getQueryParameters(key).size() == 1
            && value.equals(uri.getQueryParameter(key));
    }

    static Uri tvBrowserUri(String origin, Uri authorization) {
        String path = authorization.getEncodedPath();
        if (HostedOrigin.sameOrigin(origin, authorization.toString()) && path != null
            && !path.startsWith("/cdn-cgi/") && !path.startsWith("/.well-known/")
            && authorization.getQueryParameter("ngsw-bypass") == null)
            return authorization.buildUpon().appendQueryParameter("ngsw-bypass", "true").build();
        return authorization;
    }

    private void approveCloudflareTv(long attempt, HostedAccessSession session, String state, Uri authorization) {
        try {
            if (!scanActive(attempt, session.origin)) return;
            session.approveTvOAuth(state);
            if (TvOAuthCompletion.CALLBACK.equals(authorization.getQueryParameter("redirect_uri")))
                TvOAuthCompletion.remember(activity, session, state);
            activity.runOnUiThread(() -> {
                if (!scanActive(attempt, session.origin)) return;
                try {
                    activity.startActivity(new Intent(Intent.ACTION_VIEW, tvBrowserUri(session.origin, authorization)));
                } catch (ActivityNotFoundException e) {
                    scanMessage(attempt, session.origin, R.string.scan_tv_failed);
                }
            });
        } catch (Exception e) {
            activity.runOnUiThread(() -> scanMessage(attempt, session.origin, scanError(e)));
        }
    }

    private void approveTv(long attempt, String origin, String instance, String claim) {
        new Thread(() -> {
            try {
                if (!scanActive(attempt, origin) || !instance.equals(new PairingClient(origin).instance())) return;
                String token = new PairedCredentialStore(activity).read(origin, instance);
                if (token == null || !scanActive(attempt, origin)) return;
                String body = new JSONObject().put("claimId", claim).toString();
                PairingTransport.request(origin, "/api/v1/device-pairing/device-approve", body, token);
                activity.runOnUiThread(() -> scanMessage(attempt, origin, R.string.scan_tv_success));
            } catch (Exception e) { activity.runOnUiThread(() -> scanMessage(attempt, origin, scanError(e))); }
        }, "tv-approval").start();
    }

    private void scanMessage(int message) {
        if (!activity.isFinishing() && !activity.isDestroyed()) Toast.makeText(activity, message, Toast.LENGTH_LONG).show();
    }

    private boolean scanActive(long attempt, String origin) {
        return scanAttempts.active(attempt) && origin.equals(prefs.hostedOrigin()) && !activity.isFinishing() && !activity.isDestroyed();
    }

    private void scanMessage(long attempt, String origin, int message) {
        if (scanActive(attempt, origin)) scanMessage(message);
    }

    private int scanError(Exception e) {
        if (e instanceof PairingTransport.StatusException) {
            int status = ((PairingTransport.StatusException) e).status;
            if (status == 403) return R.string.scan_tv_forbidden;
            if (status == 404) return R.string.scan_tv_stale;
        }
        return R.string.scan_tv_failed;
    }

    void cancel() {
        scanAttempts.cancel();
        if (scanDialog != null) { scanDialog.dismiss(); scanDialog = null; }
    }

}

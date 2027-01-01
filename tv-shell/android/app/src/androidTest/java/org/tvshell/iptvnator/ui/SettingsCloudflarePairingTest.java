package org.tvshell.iptvnator.ui;

import android.app.AlertDialog;
import android.app.Instrumentation;
import android.content.Intent;
import android.widget.EditText;
import android.widget.TextView;
import androidx.test.platform.app.InstrumentationRegistry;
import junit.framework.TestCase;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.Protocol;
import okhttp3.Request;
import okhttp3.Response;
import okio.Timeout;
import org.tvshell.iptvnator.Prefs;
import org.tvshell.iptvnator.R;
import java.lang.reflect.Field;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;

/** Click the actual native Settings Pair button with a bounded synthetic HTTPS response. */
public class SettingsCloudflarePairingTest extends TestCase {
    private static final String ORIGIN = "https://synthetic-library.example";

    public void testPrimaryPairShowsActionableCloudflareInviteWithoutSelectingLibrary() throws Exception {
        check(true, false);
    }

    public void testEditingAddressRetiresPendingAccessPrompt() throws Exception {
        check(true, true);
    }

    public void testUnknownRedirectDoesNotOfferQR() throws Exception {
        check(false, false);
    }

    private void check(boolean access, boolean edit) throws Exception {
        Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        Prefs prefs = new Prefs(instrumentation.getTargetContext());
        String previous = prefs.hostedOrigin();
        String approval = prefs.approvalOrigin();
        SettingsActivity settings = (SettingsActivity) instrumentation.startActivitySync(
            new Intent(instrumentation.getTargetContext(), SettingsActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        Field discovery = SettingsActivity.class.getDeclaredField("pairingDiscoveryRequest");
        Field prompt = SettingsActivity.class.getDeclaredField("accessQrDialog");
        discovery.setAccessible(true);
        prompt.setAccessible(true);
        SyntheticCall call = new SyntheticCall(access, edit);
        discovery.set(settings, (Function<String, Call>) url -> {
            assertEquals(ORIGIN + "/api", url);
            return call;
        });
        try {
            instrumentation.runOnMainSync(() -> {
                ((EditText) settings.findViewById(R.id.host_address)).setText(ORIGIN);
                settings.findViewById(R.id.pair_host).performClick();
                assertTrue("Connect may supersede pairing discovery", settings.findViewById(R.id.connect_host).isEnabled());
            });
            assertTrue(call.started.await(5, TimeUnit.SECONDS));
            if (edit) instrumentation.runOnMainSync(() -> {
                ((EditText) settings.findViewById(R.id.host_address)).setText("https://different.example");
                assertTrue(settings.findViewById(R.id.connect_host).isEnabled());
            });
            Thread worker = Thread.getAllStackTraces().keySet().stream()
                .filter(thread -> thread.getName().equals("settings-pairing-probe"))
                .findFirst().orElse(null);
            call.release.countDown();
            if (worker != null) { worker.join(5000); assertFalse(worker.isAlive()); }
            instrumentation.waitForIdleSync();
            instrumentation.runOnMainSync(() -> {
                assertTrue(settings.findViewById(R.id.connect_host).isEnabled());
                TextView status = settings.findViewById(R.id.connection_status);
                try {
                    AlertDialog dialog = (AlertDialog) prompt.get(settings);
                    if (access && !edit) {
                        assertEquals(settings.getString(R.string.connection_access), status.getText().toString());
                        assertNotNull(dialog);
                        assertTrue(dialog.isShowing());
                        if (LibraryQrScanner.available(settings))
                            assertEquals(settings.getString(R.string.scan_qr), dialog.getButton(AlertDialog.BUTTON_POSITIVE).getText().toString());
                    } else {
                        assertNull(dialog);
                        if (!edit) assertEquals(settings.getString(R.string.connection_incompatible), status.getText().toString());
                    }
                } catch (IllegalAccessException e) { throw new AssertionError(e); }
                assertEquals(previous, prefs.hostedOrigin());
                assertEquals(approval, prefs.approvalOrigin());
            });
            if (edit) assertTrue(call.isCanceled());
        } finally {
            call.release.countDown();
            instrumentation.runOnMainSync(settings::finish);
        }
    }

    private static final class SyntheticCall implements Call {
        final CountDownLatch started = new CountDownLatch(1);
        final CountDownLatch release = new CountDownLatch(1);
        final boolean access;
        volatile boolean cancelled;
        SyntheticCall(boolean access, boolean blocked) {
            this.access=access;
            if (!blocked) release.countDown();
        }
        @Override public Request request() {
            return new Request.Builder().url(ORIGIN + "/api/v1/instance").build();
        }
        @Override public Response execute() {
            started.countDown();
            try { if (!release.await(5, TimeUnit.SECONDS)) throw new AssertionError("Probe not released"); }
            catch (InterruptedException e) { throw new AssertionError(e); }
            return new Response.Builder().request(request()).protocol(Protocol.HTTP_1_1).code(302)
                .message("Redirect").header("Location", access
                    ? "https://team.cloudflareaccess.com/cdn-cgi/access/login/synthetic-library.example"
                    : "https://unrelated.example/login").body(okhttp3.ResponseBody.create("", null)).build();
        }
        @Override public void enqueue(Callback callback) { throw new AssertionError("Unexpected async Call"); }
        @Override public void cancel() { cancelled = true; }
        @Override public boolean isExecuted() { return started.getCount() == 0; }
        @Override public boolean isCanceled() { return cancelled; }
        @Override public Timeout timeout() { return Timeout.NONE; }
        @Override public Call clone() { return new SyntheticCall(access, false); }
    }
}

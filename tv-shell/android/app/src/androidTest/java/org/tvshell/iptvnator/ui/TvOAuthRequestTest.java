package org.tvshell.iptvnator.ui;

import androidx.test.platform.app.InstrumentationRegistry;
import fi.iki.elonen.NanoHTTPD;
import java.util.HashMap;
import java.util.concurrent.atomic.AtomicInteger;
import junit.framework.TestCase;
import okhttp3.MediaType;
import okhttp3.RequestBody;
import org.json.JSONObject;

public class TvOAuthRequestTest extends TestCase {
    public void testApprovalUsesVerifiedAuthorizationEndpointWhenTokensComeFromLibrary() throws Exception {
        String origin = "https://library.example.test";
        String issuer = "https://synthetic-team.cloudflareaccess.com";
        String other = "https://unrelated-team.cloudflareaccess.com/authorize";
        JSONObject metadata = new JSONObject().put("issuer", issuer)
            .put("token_endpoint", origin + "/token").put("authorization_endpoint", issuer + "/authorize");
        JSONObject credential = new JSONObject().put("tokenEndpoint", metadata.getString("token_endpoint"));
        String authorization = issuer + "/authorize?state=" + "a".repeat(43);
        assertTrue(HostedAccessSession.acceptsTvAuthorization(origin, credential, authorization, () -> metadata));
        assertFalse(HostedAccessSession.acceptsTvAuthorization(origin, credential, other, () -> metadata));
        assertFalse(HostedAccessSession.acceptsTvAuthorization(origin, credential, issuer + "/other", () -> metadata));

        java.util.concurrent.Callable<JSONObject> unexpected = () -> {
            throw new AssertionError("Unexpected second discovery");
        };
        assertTrue(HostedAccessSession.acceptsTvAuthorization(origin, credential, origin + "/authorize", unexpected));
        credential.put("authorizationEndpoint", HostedAccessOAuth.verifiedAuthorizationEndpoint(origin, metadata));
        assertTrue(HostedAccessSession.acceptsTvAuthorization(origin, credential, authorization, unexpected));
        assertFalse(HostedAccessSession.acceptsTvAuthorization(origin, credential, other, unexpected));

        JSONObject old = new JSONObject().put("tokenEndpoint", issuer + "/token");
        assertTrue(HostedAccessSession.acceptsTvAuthorization(origin, old, authorization, unexpected));
        assertFalse(HostedAccessSession.acceptsTvAuthorization(origin, old, other, unexpected));
        metadata.put("authorization_endpoint", other);
        try {
            HostedAccessOAuth.verifiedAuthorizationEndpoint(origin, metadata);
            fail("Accepted an authorization endpoint outside the discovered issuer");
        } catch (java.io.IOException expected) { }
    }

    public void testTvAuthorizationBypassesOnlySameOriginPlayerNavigation() {
        String origin = "https://library.example.test";
        android.net.Uri local = android.net.Uri.parse(origin + "/authorize?state=synthetic");
        android.net.Uri browser = LibraryQrScanner.tvBrowserUri(origin, local);
        assertEquals("synthetic", browser.getQueryParameter("state"));
        assertEquals("true", browser.getQueryParameter("ngsw-bypass"));
        assertEquals(browser, LibraryQrScanner.tvBrowserUri(origin, browser));
        android.net.Uri edge = android.net.Uri.parse(origin + "/cdn-cgi/access/authorize");
        assertEquals(edge, LibraryQrScanner.tvBrowserUri(origin, edge));
        android.net.Uri team = android.net.Uri.parse("https://synthetic-team.cloudflareaccess.com/authorize");
        assertEquals(team, LibraryQrScanner.tvBrowserUri(origin, team));
    }

    public void testNormalCameraHandoffOnlyAcceptsOneExactShortHttpsRequest() {
        String state = "a".repeat(43);
        String url = "https://library.example.test/approve-tv#" + state;
        android.net.Uri intent = android.net.Uri.parse("iptvnator://approve-tv")
            .buildUpon().appendQueryParameter("request", url).build();
        assertEquals(url, TvApprovalLink.request(intent));
        assertNull(TvApprovalLink.request(intent.buildUpon().appendQueryParameter("request", url).build()));
        assertNull(TvApprovalLink.request(intent.buildUpon().appendQueryParameter("extra", "x").build()));
        assertNull(TvApprovalLink.request(android.net.Uri.parse("iptvnator://approve-tv")
            .buildUpon().appendQueryParameter("request", url.replace("https:", "http:")).build()));
        assertNull(TvApprovalLink.request(android.net.Uri.parse("iptvnator://approve-tv")
            .buildUpon().appendQueryParameter("request", url.replace("/approve-tv", "/pair-device")).build()));
    }
    public void testUnclaimedSharedCallbackReachesPhoneSignIn() {
        android.net.Uri uri = android.net.Uri.parse(HostedAccessOAuth.CALLBACK + "?state=" + "a".repeat(43) + "&code=phone-code");
        AtomicInteger phone = new AtomicInteger();
        AtomicInteger approval = new AtomicInteger();
        MainActivity.routeAccessCallback(uri, false, ignored -> approval.incrementAndGet(), value -> {
            assertEquals(uri, value);
            phone.incrementAndGet();
        });
        assertEquals(1, phone.get());
        assertEquals(0, approval.get());
        MainActivity.routeAccessCallback(uri, true, ignored -> approval.incrementAndGet(), ignored -> phone.incrementAndGet());
        assertEquals(1, phone.get());
        assertEquals(0, approval.get());
        MainActivity.routeAccessCallback(android.net.Uri.parse("iptvnator://approve-tv"), false,
            ignored -> approval.incrementAndGet(), ignored -> phone.incrementAndGet());
        assertEquals(1, phone.get());
        assertEquals(1, approval.get());
    }

    public void testNativeCallbackRequiresExactRoutePendingStateOriginAndLifetime() throws Exception {
        String origin = "https://library.example.test";
        String state = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";
        JSONObject pending = new JSONObject().put("origin", origin).put("state", state).put("expiresAt", 2000);
        android.net.Uri callback = android.net.Uri.parse(TvOAuthCompletion.CALLBACK + "?state=" + state + "&code=synthetic-code");
        assertTrue(TvOAuthCompletion.valid(callback, pending, origin, 1000));
        assertTrue(TvOAuthCompletion.belongsToPendingTv(callback, pending));
        assertFalse(TvOAuthCompletion.belongsToPendingTv(callback, null));
        assertFalse(TvOAuthCompletion.valid(callback, pending, origin, 2000));
        assertFalse(TvOAuthCompletion.valid(callback, pending, "https://other.example.test", 1000));
        assertFalse(TvOAuthCompletion.valid(callback.buildUpon().appendQueryParameter("state", state).build(), pending, origin, 1000));
        assertFalse(TvOAuthCompletion.valid(callback.buildUpon().appendQueryParameter("code", "second").build(), pending, origin, 1000));
        assertFalse(TvOAuthCompletion.valid(callback.buildUpon().fragment("secret").build(), pending, origin, 1000));
        assertFalse(TvOAuthCompletion.matches(android.net.Uri.parse("org.tvshell.iptvnator://oauth/other")));
        pending.put("state", "b".repeat(43));
        assertFalse("Normal phone OAuth must fall through to its own handler", TvOAuthCompletion.belongsToPendingTv(callback, pending));
        assertFalse(TvOAuthCompletion.valid(callback, pending, origin, 1000));
    }
    public void testAuthenticatedRetrievalDoesNotApproveAndExactPostRoutesAreAllowed() throws Exception {
        AtomicInteger reads = new AtomicInteger();
        AtomicInteger approvals = new AtomicInteger();
        String state = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";
        NanoHTTPD server = new NanoHTTPD("127.0.0.1", 0) {
            @Override public Response serve(IHTTPSession request) {
                try {
                    assertEquals(Method.POST, request.getMethod());
                    assertEquals("Bearer synthetic-token", request.getHeaders().get("authorization"));
                    assertEquals("synthetic-instance", request.getHeaders().get("x-iptvnator-instance-id"));
                    assertEquals("b".repeat(43), request.getHeaders().get("x-iptvnator-device-key"));
                    HashMap<String, String> body = new HashMap<>();
                    request.parseBody(body);
                    assertEquals(state, new JSONObject(body.get("postData")).getString("state"));
                    if (request.getUri().endsWith("/request")) {
                        reads.incrementAndGet();
                        return newFixedLengthResponse(Response.Status.OK, "application/json", new JSONObject()
                            .put("authorize", "https://auth.example.test/authorize")
                            .put("expiresAt", System.currentTimeMillis() + 60000).toString());
                    }
                    if (request.getUri().endsWith("/approve")) {
                        approvals.incrementAndGet();
                        return newFixedLengthResponse(Response.Status.NO_CONTENT, "text/plain", "");
                    }
                } catch (Exception failure) { throw new RuntimeException(failure); }
                return newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "");
            }
        };
        server.start();
        String origin = "http://127.0.0.1:" + server.getListeningPort();
        PairedCredentialStore store = new PairedCredentialStore(InstrumentationRegistry.getInstrumentation().getTargetContext());
        JSONObject record = new JSONObject().put("instanceId", "synthetic-instance")
            .put("accessToken", "synthetic-token").put("expiresAt", System.currentTimeMillis() + 60000)
            .put("deviceKey", "b".repeat(43));
        String encrypted = store.saveRecord(HostedAccessSession.storageKey(origin), record);
        HostedAccessSession session = new HostedAccessSession(store, origin, record, encrypted);
        try {
            assertEquals("https://auth.example.test/authorize", session.tvOAuthRequest(state).getString("authorize"));
            assertEquals(1, reads.get());
            assertEquals("Fetching details must not approve a TV", 0, approvals.get());
            session.approveTvOAuth(state);
            assertEquals(1, approvals.get());
            RequestBody empty = RequestBody.create("", MediaType.get("application/json"));
            for (String route : new String[]{"request", "approve", "complete", "start"}) {
                JSONObject input = new JSONObject().put("path", "/api/v1/device-pairing/tv-oauth/" + route)
                    .put("method", "POST");
                try { session.call(input, "synthetic-token", empty); fail("Unexpected native route allowed"); }
                catch (java.io.IOException expected) { }
            }
        } finally { store.remove(HostedAccessSession.storageKey(origin)); server.stop(); }
    }
}

package org.tvshell.iptvnator.ui;

/** Standalone JVM safety checks. */
public final class HostedProfileRoutesTest {
    private static final String ROOT = "/api/v1/profiles";
    private static final String ID = "11111111-2222-3333-4444-555555555555";
    private static void expect(boolean value, String path, String method) {
        if (HostedProfileRoutes.allowed(path, method) != value)
            throw new AssertionError(path + " " + method);
    }
    public static void main(String[] args) {
        for (String m : new String[]{"GET", "POST", "PATCH"}) expect(true, ROOT, m);
        expect(true, ROOT + "/order", "PUT");
        for (String id : new String[]{"default", ID}) {
            expect(true, ROOT + "/" + id, "PATCH");
            expect(true, ROOT + "/" + id, "DELETE");
            expect(true, ROOT + "/" + id + "/unlock", "POST");
            expect(false, ROOT + "/" + id, "PUT");
            expect(false, ROOT + "/" + id + "/unlock", "GET");
        }
        for (String path : new String[]{ROOT + "/../sources", ROOT + "/a%2fb", ROOT + "/%2e%2e", ROOT + "/" + ID + "/extra", ROOT + "/order/unlock", ROOT + "-extra"})
            for (String m : new String[]{"GET", "POST", "PATCH", "DELETE", "PUT"}) expect(false, path, m);
        expect(false, ROOT, "DELETE");
        expect(false, ROOT + "/order", "GET");
    }
}

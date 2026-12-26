package org.tvshell.iptvnator.ui;

/** Native Access/NAS transport routes for the shared profiles-v1 protocol. */
final class HostedProfileRoutes {
    private static final String ROOT = "/api/v1/profiles";
    // This matches the server profile contract (lowercase UUID or Default).
    private static final String ID = "(?:default|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";
    private HostedProfileRoutes() {}
    static boolean allowed(String path, String method) {
        if (ROOT.equals(path)) return method.matches("GET|PATCH|POST");
        if ((ROOT + "/order").equals(path)) return method.equals("PUT");
        if (path.matches(ROOT + "/" + ID)) return method.matches("PATCH|DELETE");
        return path.matches(ROOT + "/" + ID + "/unlock") && method.equals("POST");
    }
}

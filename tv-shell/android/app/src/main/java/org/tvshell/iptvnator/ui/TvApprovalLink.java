package org.tvshell.iptvnator.ui;

import android.net.Uri;

/** Browser handoff is only an input to the exact same native confirmation path. */
final class TvApprovalLink {
    private TvApprovalLink() {}
    static String request(Uri uri) {
        if (uri == null || !"iptvnator".equals(uri.getScheme()) ||
            !"approve-tv".equals(uri.getHost()) || uri.getUserInfo() != null ||
            uri.getPort() != -1 || uri.getFragment() != null ||
            (uri.getPath() != null && !uri.getPath().isEmpty()) ||
            uri.getQueryParameterNames().size() != 1 ||
            uri.getQueryParameters("request").size() != 1) return null;
        String value = uri.getQueryParameter("request");
        if (value == null || value.length() > 8192) return null;
        Uri link = Uri.parse(value);
        return "https".equals(link.getScheme()) && "/approve-tv".equals(link.getEncodedPath())
            && link.getUserInfo() == null && link.getEncodedQuery() == null
            && PairingLink.opaqueId(link.getEncodedFragment()) ? value : null;
    }
}
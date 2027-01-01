---
type: fix
area: playback
issues: [1959]
---

Built-in players on desktop no longer fail with HTTP 521 on `http://` streams from providers behind Cloudflare. IPTVnator now keeps the stream's `http://` address instead of letting Chromium switch it to `https://` because of the domain's DNS HTTPS record.

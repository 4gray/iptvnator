---
type: fix
area: settings
---

Hosted Cloudflare pairing now checks the managed connector's actual edge readiness. A disconnected connector cannot create a remote pairing invitation; retry an exited connector with its saved credentials without restarting the local library. The host also offers an explicit browser connection test rather than implying that a background Access challenge is a user login request.

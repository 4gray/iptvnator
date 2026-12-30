---
type: fix
area: web
---

The self-hosted Docker version no longer writes every request to a log file that grew without limit inside the container and contained provider user names and passwords. If you read that access log, see "Request logs" in `docker/README.md` to turn on one without the passwords.

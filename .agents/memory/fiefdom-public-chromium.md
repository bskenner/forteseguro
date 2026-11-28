---
name: Fiefdom — public headless browser checks
description: Distinguish Chromium TLS-verifier failures on the public development preview from game or server failures.
---

On 2026-11-21, automated headless Chromium could reach the public `.replit.dev`
preview, register accounts, join a private room, and start toward a match, but
some sprite requests failed with `net::ERR_CERT_VERIFIER_CHANGED`. Retrying with
the standard certificate-ignore flag produced the same result. `curl` returned
HTTP 200 for the page and individual sprites, and the same game loaded over the
local HTTP server. Combat sync could therefore be tested locally, but not
confirmed through public TLS in that automated browser.

**Why:** This prevents a browser-runtime TLS failure from being mistaken for a
gameplay or WebSocket defect, while also preventing a local test from being
reported as public-network verification.

**How to apply:** When public headless Chromium reports this error, inspect its
network failures separately from `curl` results. Use local HTTP only to check
game-engine behavior; use a physical browser or another independent public
client before claiming full online gameplay verification.

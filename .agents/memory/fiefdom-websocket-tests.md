---
name: Fiefdom — transport test clients
description: Heartbeat requirements for the hand-written WebSocket client used by transport checks.
---

Any hand-written WebSocket test client must answer server ping frames with pong frames.
Otherwise, heartbeat cleanup closes the socket before tests can observe long grace-period
and expiry behavior.

**Why:** The lobby's reconnect and cleanup timers run longer than the server's heartbeat
interval, so a client that only reads text frames creates false expiry failures.

**How to apply:** When a transport test waits through a long timeout, confirm it handles
ping/pong control frames as well as text messages.

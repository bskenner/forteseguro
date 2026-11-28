---
name: Fiefdom — persistence and hosting
description: User-approved durable account/save storage, VM hosting, and anonymous-profile behavior for Fiefdom.
---

Use Replit-managed PostgreSQL for account and save data, and a continuously
running VM for the Node server and its in-memory WebSocket lobby. Keep the
original account identifiers and password hashes. Anonymous saves remain
available without login but are scoped to a browser through a signed,
HttpOnly cookie. The former shared anonymous bucket is retained as legacy data
and is not exposed to new anonymous profiles. Clearing an anonymous cookie loses
access to that profile; there is no recovery flow yet.

**Why:** The user explicitly approved this architecture to protect accounts
and saves before hosting, while preserving no-login play and the original
server's in-memory multiplayer behavior.

**How to apply:** Do not publish or incur costs without separate approval.
Production schema changes go through Replit Publish, not application startup.
Use Replit's managed database restore controls for production recovery. Be clear
that anonymous saves are not recoverable after their cookie is lost.

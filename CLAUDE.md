# Mumbai Places Diary

A private, end-to-end encrypted map diary of Mumbai places, shared with two small friend groups.
The full design is in @docs/architecture.md — read it before planning or changing anything.

## Non-negotiables

- **The server is blind.** The Worker and D1 never see plaintext opinions, place catalogue entries or keys. Encrypt on the client; the server stores envelopes (ciphertext + metadata) only.
- **No custom crypto.** Use libsodium (libsodium-wrappers) primitives only. No hand-written ciphers, KDFs or signature schemes.
- **Location stays on the device.** Never send GPS coordinates of the user to any server or API.
- **Zero cost.** Cloudflare free tier only (Workers, D1, R2, cron). No paid APIs, no Google Maps/Places API, no Supabase/Firebase.
- **Claude assistant scope:** place catalogue (master key) + the owner's personal board, plus read-only access to the owner's own items on group boards through owner wraps (never anyone else's). It never holds group keys.
- **No Public board.** Opinions go to Personal alone (only its owner reads it) or to one or more groups, never both; the master key holds the catalogue and profiles, never opinions.
- **No moderation.** No code path lets anyone (including admin) hide or delete another person's opinion.

## Data model in one paragraph

Places hold shared facts (written once; only admin edits). People attach opinions (status, tag definition, tag, comment). Each opinion is encrypted once with a random content key, wrapped once per chosen board. Boards: each group (group key) and personal (personal key); an opinion goes to Personal alone or to one or more groups. The master key (everyone) holds only the place catalogue and profiles. Default board for new opinions: personal. A place is on a person's list only with a status opinion (Visited / Want to). A board shows only opinions from its own members. Leaving a group deletes that person's opinions on its board and rotates the group key. Every item has one author, so sync is last-write-wins per envelope.

## Stack

- Next.js + React + TypeScript (strict), deployed to Cloudflare Workers.
- Separate API Worker (Hono) at `map.snehilsinha.com`: sync, invites, key backups, MCP server, resolver queue.
- D1 for envelopes, wrapped keys, devices. R2 for the Mumbai PMTiles map file.
- MapLibre GL + PMTiles. IndexedDB on device.
- Android: Capacitor shell + custom Kotlin geofencing plugin (CMF Phone 1, Nothing OS).
- Domain DNS is already on Cloudflare.

## Conventions

- TypeScript strict mode; no `any` in crypto, sync or envelope code.
- Crypto and envelope logic live in one package/module with unit tests; UI code never calls libsodium directly.
- D1 schema changes go through Wrangler migrations, never ad-hoc SQL.
- Never log decrypted content, keys or passphrases, on client or server.
- Use the Cloudflare docs MCP / skills for current Workers, D1 and R2 APIs rather than memory.

## Current phase

Phase 7 — Android app (`apps/android`, see docs/android.md): Capacitor shell around the live site, native share target, and on-device nearby alerts through a Kotlin geofencing plugin. Phases 1–6 are live. GitHub Actions builds the APK.

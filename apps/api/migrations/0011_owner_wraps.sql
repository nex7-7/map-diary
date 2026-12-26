-- Lets the owner's Claude device read the owner's own items on group boards, never anyone
-- else's, without holding a group key.
--
-- An owner wrap is a copy of an envelope's content key, wrapped by the author's own device
-- under a key derived from the author's Personal board key at key_version (see
-- packages/crypto/src/envelope.ts). Only the author's devices and their Claude device hold
-- that key. The author's devices add one to each of their items that is posted to a group,
-- and again whenever the item gets a new version (a new content key): a row whose
-- envelope_updated_at no longer matches the envelope is stale and ignored.
--
-- The server sees only that a wrap exists; it cannot open it.
CREATE TABLE envelope_owner_wraps (
  envelope_id          TEXT PRIMARY KEY REFERENCES envelopes (id),
  envelope_updated_at  INTEGER NOT NULL,   -- the envelope version this wrap opens
  key_version          INTEGER NOT NULL,   -- the author's Personal board key version
  nonce                BLOB NOT NULL,
  wrapped_key          BLOB NOT NULL,
  created_at           INTEGER NOT NULL
);

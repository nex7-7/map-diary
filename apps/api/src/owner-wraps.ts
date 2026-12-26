import { Hono } from "hono";
import { fromBase64, toBase64 } from "@map-diary/crypto";
import { readBody, requireDevice, type AuthedEnv } from "./auth";
import { bytes, fail, isB64, isId, isMillis, isObject, isPositiveInt } from "./http";

/**
 * Owner wraps let the account's Claude device read the account's own items on group boards
 * (statuses, tags, tag definitions, comments and dropped pins), and nobody else's. Claude
 * never holds a group key: the author's own devices copy each item's content key under a key
 * derived from their Personal board key, which the Claude device already holds. See
 * migration 0011.
 *
 * The author's devices ask which of their group items lack a current wrap, and send them.
 * A Claude device may call neither route (it is not in `claudeMayCall`).
 */

/** The item types Claude may read through an owner wrap: the owner's opinions and dropped pins. */
export const OWNER_WRAP_TYPES = ["status", "tag_def", "tag", "comment", "private_place"] as const;

const MAX_WRAPS = 200;

/** True (1) when the account has a Claude device that has not been revoked. */
const HAS_CLAUDE = `EXISTS (SELECT 1 FROM devices d WHERE d.account_id = ?1 AND d.kind = 'claude' AND d.revoked_at IS NULL)`;

/** The account's own live items on a group board, not also on their Personal board, that lack a current owner wrap. */
const MISSING = `SELECT e.id FROM envelopes e
   WHERE e.author_id = ?1 AND e.deleted_at IS NULL
     AND e.type IN (SELECT value FROM json_each(?2))
     AND EXISTS (SELECT 1 FROM envelope_boards gb JOIN boards g ON g.id = gb.board_id AND g.kind = 'group'
                  WHERE gb.envelope_id = e.id AND gb.removed_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM envelope_boards pb JOIN boards p ON p.id = pb.board_id AND p.kind = 'personal'
                      WHERE pb.envelope_id = e.id AND pb.removed_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM envelope_owner_wraps w
                      WHERE w.envelope_id = e.id AND w.envelope_updated_at = e.updated_at)`;

export const ownerWraps = new Hono<AuthedEnv>();

/**
 * The account's group items that need an owner wrap, each with one of its group wraps for the
 * device to unwrap, and the Personal key version to wrap under. Empty when the account has no
 * Claude device, so nobody else's devices do this work.
 */
ownerWraps.get("/owner-wraps/missing", readBody, requireDevice, async (c) => {
  const { accountId } = c.var.device;
  const db = c.env.DB;
  const personal = await db
    .prepare("SELECT key_version FROM boards WHERE kind = 'personal' AND owner_account_id = ?")
    .bind(accountId)
    .first<{ key_version: number }>();
  if (!personal) return c.json({ envelopes: [], more: false });
  const { results } = await db
    .prepare(
      `SELECT e.id, e.updated_at, eb.board_id, eb.key_version, eb.nonce, eb.wrapped_key
         FROM envelopes e
         JOIN envelope_boards eb ON eb.envelope_id = e.id AND eb.removed_at IS NULL
         JOIN boards g ON g.id = eb.board_id AND g.kind = 'group'
        WHERE ${HAS_CLAUDE} AND e.id IN (${MISSING} ORDER BY e.id LIMIT ?3)
        ORDER BY e.id, eb.board_id`,
    )
    .bind(accountId, JSON.stringify(OWNER_WRAP_TYPES), MAX_WRAPS + 1)
    .all<{ id: string; updated_at: number; board_id: string; key_version: number; nonce: unknown; wrapped_key: unknown }>();

  // One group wrap per item is enough to copy its content key.
  const byId = new Map<string, (typeof results)[number]>();
  for (const r of results) if (!byId.has(r.id)) byId.set(r.id, r);
  const rows = [...byId.values()];
  return c.json({
    personalKeyVersion: personal.key_version,
    envelopes: rows.slice(0, MAX_WRAPS).map((r) => ({
      id: r.id,
      updatedAt: r.updated_at,
      wrap: { boardId: r.board_id, keyVersion: r.key_version, nonce: toBase64(bytes(r.nonce)), wrappedKey: toBase64(bytes(r.wrapped_key)) },
    })),
    more: rows.length > MAX_WRAPS,
  });
});

interface NewWrap {
  envelopeId: string;
  updatedAt: number;
  keyVersion: number;
  nonce: string;
  wrappedKey: string;
}

function parseWraps(value: unknown): NewWrap[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_WRAPS) return null;
  const out: NewWrap[] = [];
  for (const w of value) {
    if (!isObject(w)) return null;
    const { envelopeId, updatedAt, keyVersion, nonce, wrappedKey } = w;
    // A 24-byte nonce and a 32-byte key plus its 16-byte tag.
    if (!isId(envelopeId) || !isMillis(updatedAt) || !isPositiveInt(keyVersion)) return null;
    if (!isB64(nonce, 32) || nonce.length !== 32 || !isB64(wrappedKey, 64) || wrappedKey.length !== 64) return null;
    out.push({ envelopeId, updatedAt, keyVersion, nonce, wrappedKey });
  }
  if (new Set(out.map((w) => w.envelopeId)).size !== out.length) return null;
  return out;
}

/**
 * Stores owner wraps for the account's own items. Each must be for the envelope's current
 * version and the Personal board's current key version; anything else is skipped and the
 * device asks again on a later sync.
 */
ownerWraps.post("/owner-wraps", readBody, requireDevice, async (c) => {
  const body = c.var.body;
  const wraps = parseWraps(isObject(body) ? body.wraps : undefined);
  if (!wraps) return fail(c, 400, "bad_request");
  const { accountId } = c.var.device;
  const db = c.env.DB;
  const now = Date.now();
  const results = await db.batch(
    wraps.map((w) =>
      db
        .prepare(
          `INSERT INTO envelope_owner_wraps (envelope_id, envelope_updated_at, key_version, nonce, wrapped_key, created_at)
           SELECT e.id, e.updated_at, ?3, ?4, ?5, ?6 FROM envelopes e
            WHERE e.id = ?1 AND e.author_id = ?7 AND e.updated_at = ?2 AND e.deleted_at IS NULL
              AND e.type IN (SELECT value FROM json_each(?8))
              AND ?3 = (SELECT key_version FROM boards WHERE kind = 'personal' AND owner_account_id = ?7)
           ON CONFLICT (envelope_id) DO UPDATE SET envelope_updated_at = excluded.envelope_updated_at,
             key_version = excluded.key_version, nonce = excluded.nonce, wrapped_key = excluded.wrapped_key,
             created_at = excluded.created_at`,
        )
        .bind(w.envelopeId, w.updatedAt, w.keyVersion, fromBase64(w.nonce), fromBase64(w.wrappedKey), now, accountId, JSON.stringify(OWNER_WRAP_TYPES)),
    ),
  );
  const stored = wraps.filter((_, i) => (results[i]?.meta.changes ?? 0) > 0).map((w) => w.envelopeId);
  return c.json({ stored });
});

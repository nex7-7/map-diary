import {
  CryptoError,
  decryptStoredEnvelope,
  decryptWithOwnerWrap,
  ownerWrapKey,
  wipe,
  type BoardKey,
  type JsonValue,
} from "@map-diary/crypto";
import { bytes } from "./http";
import { OWNER_WRAP_TYPES } from "./owner-wraps";

/**
 * Reading for the Claude assistant. The Claude device holds only the master and Personal
 * board keys, so it reads what is posted there, plus the owner's own items on group boards
 * through their owner wraps (migration 0011): a copy of each item's content key under a key
 * derived from the owner's Personal key. Other people's group items stay out of reach. The
 * Worker decrypts on the fly for one tool call and keeps nothing.
 *
 * The free plan allows about 10 ms of CPU per request, so reads decrypt only the envelopes a
 * tool needs, straight from D1's bytes (no base64), and skip signature checks: every envelope
 * was verified when it was pushed.
 */

/** An unlocked Claude device for the length of one call. */
export interface ClaudeSession {
  deviceId: string;
  /** The owner's account: Claude writes as them, signed by its own device key. */
  accountId: string;
  signSecretKey: Uint8Array;
  /** The master board (when there is one) and the owner's Personal board, at their current key versions. */
  boards: { id: string; kind: "master" | "personal"; keyVersion: number }[];
  /** Every key version the Claude device holds for those boards. */
  keys: BoardKey[];
  /** Owner wrap keys derived during the call, by Personal key version; wiped with the session. */
  ownerKeys?: Map<number, Uint8Array>;
}

/** Forgets a session's secrets once the call is answered. */
export function wipeSession(session: ClaudeSession): void {
  wipe(session.signSecretKey, ...session.keys.map((k) => k.key), ...(session.ownerKeys?.values() ?? []));
  session.ownerKeys?.clear();
}

/**
 * Most envelopes one call decrypts. About 10 µs each from D1's bytes, so this keeps a call
 * near the CPU limit even on a large diary; past it, results say they are incomplete.
 */
export const MAX_DECRYPTS = 800;

export interface Item {
  id: string;
  type: string;
  authorId: string;
  deviceId: string;
  placeId: string | null;
  createdAt: number;
  updatedAt: number;
  /** The session's boards the item is posted to. */
  boardIds: string[];
  /** True for the owner's own item on a group board, read through its owner wrap. */
  onGroup: boolean;
  payload: JsonValue;
}

export interface ItemFilter {
  types: readonly string[];
  ids?: readonly string[];
  placeIds?: readonly string[];
  authorIds?: readonly string[];
}

export interface Loaded {
  items: Item[];
  /** True when the decrypt budget ran out before every match was read. */
  truncated: boolean;
}

type Row = {
  id: string;
  v: number;
  type: string;
  author_id: string;
  device_id: string;
  place_id: string | null;
  created_at: number;
  updated_at: number;
  nonce: unknown;
  ciphertext: unknown;
  board_id: string;
  key_version: number;
  wrap_nonce: unknown;
  wrapped_key: unknown;
  /** 1 for an owner wrap rather than a board's wrap. */
  owner?: number;
};

/** Live envelope columns, the same in both reads. */
const COLUMNS = `e.id, e.v, e.type, e.author_id, e.device_id, e.place_id, e.created_at, e.updated_at, e.nonce, e.ciphertext`;

/** Shares one decrypt budget across the reads of a single tool call. */
export class Reader {
  private decrypts = 0;

  constructor(
    private readonly db: D1Database,
    private readonly session: ClaudeSession,
  ) {}

  /** Live items on the session's boards, and the owner's own group items, that match, newest first. */
  async load(filter: ItemFilter): Promise<Loaded> {
    if ([filter.ids, filter.placeIds, filter.authorIds].some((l) => l !== undefined && l.length === 0)) {
      return { items: [], truncated: false };
    }
    const where: string[] = ["e.type IN (SELECT value FROM json_each(?1))"];
    const params: unknown[] = [JSON.stringify(filter.types)];
    const list = (column: string, values: readonly string[] | undefined) => {
      if (!values) return;
      params.push(JSON.stringify(values));
      where.push(`${column} IN (SELECT value FROM json_each(?${params.length}))`);
    };
    list("e.id", filter.ids);
    list("e.place_id", filter.placeIds);
    list("e.author_id", filter.authorIds);
    const n = params.length;
    const live = "e.deleted_at IS NULL";

    const onBoards = this.db
      .prepare(
        `SELECT ${COLUMNS}, eb.board_id, eb.key_version, eb.nonce AS wrap_nonce, eb.wrapped_key
           FROM envelope_boards eb JOIN envelopes e ON e.id = eb.envelope_id
          WHERE ${where.join(" AND ")} AND eb.board_id IN (SELECT value FROM json_each(?${n + 1}))
            AND eb.removed_at IS NULL AND ${live}`,
      )
      .bind(...params, JSON.stringify(this.session.boards.map((b) => b.id)));

    // The owner's own items on group boards, through owner wraps for their current version.
    const ownTypes = filter.types.filter((t) => (OWNER_WRAP_TYPES as readonly string[]).includes(t));
    const wantsOwn = ownTypes.length > 0 && (!filter.authorIds || filter.authorIds.includes(this.session.accountId));
    const own = wantsOwn
      ? this.db
          .prepare(
            `SELECT ${COLUMNS}, '' AS board_id, w.key_version, w.nonce AS wrap_nonce, w.wrapped_key, 1 AS owner
               FROM envelope_owner_wraps w JOIN envelopes e ON e.id = w.envelope_id
              WHERE ${where.join(" AND ")} AND e.author_id = ?${n + 1} AND w.envelope_updated_at = e.updated_at AND ${live}
                AND EXISTS (SELECT 1 FROM envelope_boards gb JOIN boards g ON g.id = gb.board_id AND g.kind = 'group'
                             WHERE gb.envelope_id = e.id AND gb.removed_at IS NULL)`,
          )
          .bind(...params, this.session.accountId)
      : undefined;

    const [boardRows, ownRows] = await Promise.all([onBoards.all<Row>(), own ? own.all<Row>() : Promise.resolve({ results: [] as Row[] })]);
    const results = [...boardRows.results, ...ownRows.results].sort(
      (a, b) => b.updated_at - a.updated_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : (a.owner ?? 0) - (b.owner ?? 0)),
    );

    // An envelope on both boards, or with an owner wrap too, comes back more than once: read it
    // once, through a key the device holds (a board's wrap first).
    const byId = new Map<string, Row[]>();
    for (const r of results) {
      const rows = byId.get(r.id);
      if (rows) rows.push(r);
      else byId.set(r.id, [r]);
    }

    const items: Item[] = [];
    let truncated = false;
    for (const rows of byId.values()) {
      if (this.decrypts >= MAX_DECRYPTS) {
        truncated = true;
        break;
      }
      const first = rows[0]!;
      const payload = this.open(rows);
      if (payload === undefined) continue;
      items.push({
        id: first.id,
        type: first.type,
        authorId: first.author_id,
        deviceId: first.device_id,
        placeId: first.place_id,
        createdAt: first.created_at,
        updatedAt: first.updated_at,
        boardIds: rows.filter((r) => r.owner !== 1).map((r) => r.board_id),
        onGroup: rows.some((r) => r.owner === 1),
        payload,
      });
    }
    return { items, truncated };
  }

  /** The owner wrap key for one Personal key version, derived once per call. */
  private ownerKey(version: number): Uint8Array | undefined {
    const personal = this.session.boards.find((b) => b.kind === "personal");
    if (!personal) return undefined;
    this.session.ownerKeys ??= new Map();
    const cached = this.session.ownerKeys.get(version);
    if (cached) return cached;
    const key = this.session.keys.find((k) => k.boardId === personal.id && k.version === version);
    if (!key) return undefined;
    const derived = ownerWrapKey(key.key);
    this.session.ownerKeys.set(version, derived);
    return derived;
  }

  private open(rows: Row[]): JsonValue | undefined {
    for (const r of [...rows].sort((a, b) => (a.owner ?? 0) - (b.owner ?? 0))) {
      const stored = {
        v: r.v,
        id: r.id,
        type: r.type,
        authorId: r.author_id,
        placeId: r.place_id,
        createdAt: r.created_at,
        nonce: bytes(r.nonce),
        ciphertext: bytes(r.ciphertext),
      };
      const wrap = { keyVersion: r.key_version, nonce: bytes(r.wrap_nonce), wrappedKey: bytes(r.wrapped_key) };
      try {
        if (r.owner === 1) {
          const ownerKey = this.ownerKey(r.key_version);
          if (!ownerKey) continue; // a Personal version the Claude device has not been given yet
          this.decrypts++;
          return decryptWithOwnerWrap(stored, wrap, ownerKey);
        }
        const key = this.session.keys.find((k) => k.boardId === r.board_id && k.version === r.key_version);
        if (!key) continue; // a version the Claude device has not been given yet
        this.decrypts++;
        return decryptStoredEnvelope(stored, { boardId: r.board_id, ...wrap }, key.key);
      } catch (err) {
        if (!(err instanceof CryptoError)) throw err;
      }
    }
    return undefined;
  }
}

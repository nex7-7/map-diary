import { getSodium } from "./sodium";
import { CryptoError } from "./errors";
import { canonicalBytes, fromBase64, fromUtf8, randomId, toBase64, utf8 } from "./encoding";
import type { BoardKey } from "./keys";

export const ENVELOPE_VERSION = 1;

export const ENVELOPE_TYPES = [
  "place",
  "private_place",
  "status",
  "tag_def",
  "tag",
  "comment",
  /** A person's display name, posted to the master board. */
  "profile",
  /** A group's name, posted to the group's own board. */
  "group",
  /** A name for one of the author's devices, on their Personal board. */
  "device_name",
  /**
   * A place waiting for the resolver, with its job's one-time key, on the author's Personal
   * board alone, so any of their devices can collect the answer and finish it.
   */
  "pending",
] as const;

export type EnvelopeType = (typeof ENVELOPE_TYPES)[number];

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/** The content key for this envelope, wrapped with one board's key. */
export interface WrappedContentKey {
  boardId: string;
  keyVersion: number;
  /** base64url */
  nonce: string;
  /** base64url */
  wrappedKey: string;
}

/**
 * What the server stores and sees. Everything except `ciphertext` (and the wrapped keys)
 * is plaintext metadata, as accepted in the architecture's privacy ledger.
 */
export interface Envelope {
  v: typeof ENVELOPE_VERSION;
  id: string;
  type: EnvelopeType;
  /** The person who wrote the item. */
  authorId: string;
  /** The device that signed it (each device has its own signing key). */
  deviceId: string;
  placeId: string | null;
  /** Unix milliseconds. */
  createdAt: number;
  /** Unix milliseconds; sync is last-write-wins on this per envelope id. */
  updatedAt: number;
  boards: WrappedContentKey[];
  /** base64url */
  nonce: string;
  /** base64url, XChaCha20-Poly1305 of the JSON payload. */
  ciphertext: string;
  /** base64url, Ed25519 detached signature over every other field. */
  signature: string;
}

export interface SealInput {
  type: EnvelopeType;
  authorId: string;
  deviceId: string;
  placeId: string | null;
  payload: JsonValue;
  /** One or more boards the item is posted to. */
  boards: readonly BoardKey[];
  signSecretKey: Uint8Array;
  /** Reuse to write a new version of an existing item. Defaults to a fresh id. */
  id?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface OpenOptions {
  /** Returns the key for a board version this device holds, if any. */
  boardKey: (boardId: string, version: number) => Uint8Array | undefined;
  /** The Ed25519 public key registered for `envelope.deviceId`. */
  signerPublicKey: Uint8Array;
}

export interface OpenedEnvelope {
  envelope: Envelope;
  payload: JsonValue;
  /** The board whose key was used to open it. */
  boardId: string;
}

// Content AAD binds only fields that never change for an id, so boards can be
// re-wrapped and re-signed later without re-encrypting the payload.
function contentAad(e: Pick<Envelope, "v" | "id" | "type" | "authorId" | "placeId" | "createdAt">): Uint8Array {
  return canonicalBytes(["map-diary/content", e.v, e.id, e.type, e.authorId, e.placeId, e.createdAt]);
}

function wrapAad(envelopeId: string, boardId: string, keyVersion: number): Uint8Array {
  return canonicalBytes(["map-diary/wrap", ENVELOPE_VERSION, envelopeId, boardId, keyVersion]);
}

function sortedBoards(boards: readonly WrappedContentKey[]): WrappedContentKey[] {
  return [...boards].sort((a, b) =>
    a.boardId === b.boardId ? a.keyVersion - b.keyVersion : a.boardId < b.boardId ? -1 : 1,
  );
}

/** The exact bytes the signature covers. */
export function signedBytes(e: Omit<Envelope, "signature">): Uint8Array {
  return canonicalBytes([
    "map-diary/envelope",
    e.v,
    e.id,
    e.type,
    e.authorId,
    e.deviceId,
    e.placeId,
    e.createdAt,
    e.updatedAt,
    sortedBoards(e.boards).map((b) => [b.boardId, b.keyVersion, b.nonce, b.wrappedKey]),
    e.nonce,
    e.ciphertext,
  ]);
}

function assertTimestamp(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new CryptoError("invalid_input", `${name} must be a non-negative integer (ms)`);
  }
}

/** Encrypts a payload once with a random content key and wraps that key for each board. */
export function sealEnvelope(input: SealInput): Envelope {
  const sodium = getSodium();
  if (input.boards.length === 0) {
    throw new CryptoError("invalid_input", "An envelope needs at least one board");
  }
  const boardIds = new Set(input.boards.map((b) => b.boardId));
  if (boardIds.size !== input.boards.length) {
    throw new CryptoError("invalid_input", "Each board may appear only once");
  }

  const now = Date.now();
  const createdAt = input.createdAt ?? now;
  const updatedAt = input.updatedAt ?? Math.max(now, createdAt);
  assertTimestamp("createdAt", createdAt);
  assertTimestamp("updatedAt", updatedAt);

  const header = {
    v: ENVELOPE_VERSION,
    id: input.id ?? randomId(),
    type: input.type,
    authorId: input.authorId,
    deviceId: input.deviceId,
    placeId: input.placeId,
    createdAt,
    updatedAt,
  } as const;

  const contentKey = sodium.crypto_aead_xchacha20poly1305_ietf_keygen();
  try {
    const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
      utf8(JSON.stringify(input.payload)),
      contentAad(header),
      null,
      nonce,
      contentKey,
    );

    const boards = input.boards.map((board): WrappedContentKey => {
      const wrapNonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
      const wrapped = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
        contentKey,
        wrapAad(header.id, board.boardId, board.version),
        null,
        wrapNonce,
        board.key,
      );
      return {
        boardId: board.boardId,
        keyVersion: board.version,
        nonce: toBase64(wrapNonce),
        wrappedKey: toBase64(wrapped),
      };
    });

    const unsigned: Omit<Envelope, "signature"> = {
      ...header,
      boards: sortedBoards(boards),
      nonce: toBase64(nonce),
      ciphertext: toBase64(ciphertext),
    };
    const signature = sodium.crypto_sign_detached(signedBytes(unsigned), input.signSecretKey);
    return { ...unsigned, signature: toBase64(signature) };
  } finally {
    sodium.memzero(contentKey);
  }
}

/** Checks the author device's signature. Needs no board keys, so the server can run it too. */
export function verifyEnvelope(envelope: Envelope, signerPublicKey: Uint8Array): boolean {
  if (envelope.v !== ENVELOPE_VERSION) return false;
  const { signature, ...unsigned } = envelope;
  try {
    return getSodium().crypto_sign_verify_detached(
      fromBase64(signature),
      signedBytes(unsigned),
      signerPublicKey,
    );
  } catch {
    return false;
  }
}

/** Verifies, then decrypts with the first board key this device holds. */
export function openEnvelope(envelope: Envelope, options: OpenOptions): OpenedEnvelope {
  if (envelope.v !== ENVELOPE_VERSION) {
    throw new CryptoError("unsupported_version", `Unsupported envelope version ${String(envelope.v)}`);
  }
  if (!verifyEnvelope(envelope, options.signerPublicKey)) {
    throw new CryptoError("bad_signature", "Envelope signature is invalid");
  }

  let triedAKey = false;
  for (const board of envelope.boards) {
    const boardKey = options.boardKey(board.boardId, board.keyVersion);
    if (!boardKey) continue;
    triedAKey = true;
    const wrap = { ...board, nonce: fromBase64(board.nonce), wrappedKey: fromBase64(board.wrappedKey) };
    const contentKey = unwrapContentKey(envelope.id, wrap, boardKey);
    // A wrong or stale key for this board; another board may still work.
    if (!contentKey) continue;
    const payload = decryptPayload(
      { ...envelope, nonce: fromBase64(envelope.nonce), ciphertext: fromBase64(envelope.ciphertext) },
      contentKey,
    );
    return { envelope, payload, boardId: board.boardId };
  }

  if (triedAKey) {
    throw new CryptoError("decrypt_failed", "Could not unwrap the content key with any held board key");
  }
  throw new CryptoError("no_board_key", "This device holds no key for any of the envelope's boards");
}

/** An envelope's encrypted fields as raw bytes, the way D1 stores them. */
export interface StoredEnvelope {
  v: number;
  id: string;
  type: string;
  authorId: string;
  placeId: string | null;
  createdAt: number;
  nonce: Uint8Array;
  ciphertext: Uint8Array;
}

/** One board's wrap of an envelope's content key, as raw bytes. */
export interface StoredWrap {
  boardId: string;
  keyVersion: number;
  nonce: Uint8Array;
  wrappedKey: Uint8Array;
}

/**
 * Decrypts a stored envelope through one board's wrap, without checking the signature and
 * without base64. Only for a reader that trusts where the bytes came from: the Worker reads
 * for the Claude assistant envelopes whose signatures it checked when they were pushed, and
 * skips both the Ed25519 check and base64 to stay inside the Workers CPU limit.
 */
export function decryptStoredEnvelope(envelope: StoredEnvelope, wrap: StoredWrap, boardKey: Uint8Array): JsonValue {
  if (envelope.v !== ENVELOPE_VERSION) {
    throw new CryptoError("unsupported_version", `Unsupported envelope version ${String(envelope.v)}`);
  }
  const contentKey = unwrapContentKey(envelope.id, wrap, boardKey);
  if (!contentKey) throw new CryptoError("decrypt_failed", "Could not unwrap the content key with this board key");
  return decryptPayload(envelope, contentKey);
}

/**
 * An owner wrap: a copy of an envelope's content key for its author's own readers, outside
 * the envelope's boards. The author's devices add one to each item they post to a group, so
 * the author's Claude device can read their own group items without holding any group key.
 * It is wrapped under a key derived from the author's Personal board key at `keyVersion`,
 * which only the author's devices and their Claude device hold, so it opens nothing for
 * anyone else. It is not signed: a wrong wrap only fails to decrypt, since the payload's own
 * AEAD check still has to pass.
 */
export interface OwnerWrap {
  /** The Personal board key version the wrapping key was derived from. */
  keyVersion: number;
  nonce: Uint8Array;
  wrappedKey: Uint8Array;
}

const CTX_OWNER_WRAP = "mdowner_";

/** The key owner wraps use, derived from one version of the author's Personal board key. */
export function ownerWrapKey(personalBoardKey: Uint8Array): Uint8Array {
  return getSodium().crypto_kdf_derive_from_key(32, 1, CTX_OWNER_WRAP, personalBoardKey);
}

function ownerWrapAad(envelopeId: string, authorId: string, keyVersion: number): Uint8Array {
  return canonicalBytes(["map-diary/owner-wrap", ENVELOPE_VERSION, envelopeId, authorId, keyVersion]);
}

/**
 * Makes an owner wrap for an envelope from one of its board wraps: unwraps the content key
 * with that board's key and wraps it again under the owner key of `personal`. Throws when the
 * board key does not open the wrap.
 */
export function ownerWrapContentKey(
  envelope: { id: string; authorId: string },
  from: StoredWrap,
  boardKey: Uint8Array,
  personal: BoardKey,
): OwnerWrap {
  const sodium = getSodium();
  const contentKey = unwrapContentKey(envelope.id, from, boardKey);
  if (!contentKey) throw new CryptoError("decrypt_failed", "Could not unwrap the content key with this board key");
  const ownerKey = ownerWrapKey(personal.key);
  try {
    const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    const wrappedKey = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
      contentKey,
      ownerWrapAad(envelope.id, envelope.authorId, personal.version),
      null,
      nonce,
      ownerKey,
    );
    return { keyVersion: personal.version, nonce, wrappedKey };
  } finally {
    sodium.memzero(contentKey);
    sodium.memzero(ownerKey);
  }
}

/**
 * Decrypts a stored envelope through its owner wrap, with the owner key (`ownerWrapKey`) for
 * the wrap's Personal key version. Like `decryptStoredEnvelope`, it skips the signature check,
 * so it is only for a reader that trusts where the bytes came from.
 */
export function decryptWithOwnerWrap(envelope: StoredEnvelope, wrap: OwnerWrap, ownerKey: Uint8Array): JsonValue {
  if (envelope.v !== ENVELOPE_VERSION) {
    throw new CryptoError("unsupported_version", `Unsupported envelope version ${String(envelope.v)}`);
  }
  let contentKey: Uint8Array;
  try {
    contentKey = getSodium().crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      wrap.wrappedKey,
      ownerWrapAad(envelope.id, envelope.authorId, wrap.keyVersion),
      wrap.nonce,
      ownerKey,
    );
  } catch {
    throw new CryptoError("decrypt_failed", "Could not unwrap the content key with this owner key");
  }
  return decryptPayload(envelope, contentKey);
}

function unwrapContentKey(envelopeId: string, wrap: StoredWrap, boardKey: Uint8Array): Uint8Array | null {
  try {
    return getSodium().crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      wrap.wrappedKey,
      wrapAad(envelopeId, wrap.boardId, wrap.keyVersion),
      wrap.nonce,
      boardKey,
    );
  } catch {
    return null;
  }
}

/** Decrypts the payload with its content key, then wipes the key. */
function decryptPayload(envelope: StoredEnvelope, contentKey: Uint8Array): JsonValue {
  const sodium = getSodium();
  let plaintext: Uint8Array;
  try {
    plaintext = sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      envelope.ciphertext,
      contentAad({ ...envelope, v: ENVELOPE_VERSION, type: envelope.type as EnvelopeType }),
      envelope.nonce,
      contentKey,
    );
  } catch {
    throw new CryptoError("decrypt_failed", "Could not decrypt the envelope payload");
  } finally {
    sodium.memzero(contentKey);
  }
  try {
    return JSON.parse(fromUtf8(plaintext)) as JsonValue;
  } catch {
    throw new CryptoError("bad_payload", "Envelope payload is not valid JSON");
  }
}

import { ready, signRequest, type DeviceKind, type Envelope, type KeyBackup } from "@map-diary/crypto";

/** The device's request-signing identity. */
export interface Signer {
  deviceId: string;
  signSecretKey: Uint8Array;
}

/** An error response from the API Worker; `code` is its `error` field. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`API ${status}: ${code}`);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

/** The network failed before any response; the sync loop treats this as offline. */
export class NetworkError extends Error {
  constructor() {
    super("Network request failed");
    this.name = "NetworkError";
  }
}

export interface ApiOptions {
  /** Origin of the API Worker, for example `https://map.snehilsinha.com`. Empty means same origin. */
  origin: string;
  fetch?: (request: Request) => Promise<Response>;
  /** Server clock offset correction; defaults to Date.now. */
  now?: () => number;
}

export interface DeviceBody {
  id: string;
  kind: DeviceKind;
  signPublicKey: string;
  boxPublicKey: string;
  authorization: string;
}

/** An own group item lacking an owner wrap, with one of its group wraps to copy the content key from. */
export interface MissingOwnerWrap {
  id: string;
  updatedAt: number;
  wrap: { boardId: string; keyVersion: number; nonce: string; wrappedKey: string };
}

export interface MissingOwnerWraps {
  /** Absent when the account has no Personal board yet. */
  personalKeyVersion?: number;
  envelopes: MissingOwnerWrap[];
  more: boolean;
}

/** A copy of an item's content key under the owner's Personal-derived key, base64url. */
export interface NewOwnerWrap {
  envelopeId: string;
  updatedAt: number;
  keyVersion: number;
  nonce: string;
  wrappedKey: string;
}

export interface WrappedBoardKey {
  boardId: string;
  keyVersion: number;
  wrappedKey: string;
}

export interface KeyBackupBody {
  lookup: string;
  backup: KeyBackup;
}

export type PairingState = "waiting" | "joined" | "approved";

export interface PairingView {
  state: PairingState;
  expiresAt: number;
  device?: Omit<DeviceBody, "authorization">;
  mac?: string;
}

export interface MeResponse {
  account: { id: string; isAdmin: boolean; boxPublicKey: string | null; boxKeyVersion: number; hasPassphrase: boolean };
  deviceId: string;
  boards: {
    id: string;
    kind: string;
    keyVersion: number;
    rotationDue?: boolean;
    memberIds?: string[];
    keys: { keyVersion: number; accountKeyVersion: number; wrappedKey: string }[];
  }[];
  devices: {
    id: string;
    kind: string;
    signPublicKey: string;
    boxPublicKey: string;
    createdAt: number;
    lastSeenAt: number | null;
    revokedAt: number | null;
    /** Signed out by the admin; the account waits for its owner to move it to new keys. */
    rekeyDue?: boolean;
    /** A Claude device's master and Personal key versions, wrapped straight to it. */
    boardKeys?: { boardId: string; keyVersion: number }[];
  }[];
}

/** Registers a Claude device: its public keys, its sealed secret keys and its board keys. */
export interface ClaudeDeviceBody {
  device: { id: string; signPublicKey: string; boxPublicKey: string; authorization: string };
  connector: { secretHash: string; nonce: string; sealedKeys: string };
  boardKeys: WrappedBoardKey[];
}

export interface PushResponse {
  accepted: string[];
  unchanged: string[];
  /** `placeId` is set for `duplicate_place`: the catalogue place that already has the link. */
  rejected: { id: string | null; reason: string; placeId?: string }[];
}

/** A board the account is in, as the Worker reports it. */
export interface BoardSummary {
  id: string;
  kind: string;
  keyVersion: number;
  /** A member left this group; a remaining member's device moves it to a new key. */
  rotationDue?: boolean;
  /** A group's members, whose opinions its board shows. */
  memberIds?: string[];
}

/** A member of a board and their current account box key, for wrapping a rotated key to them. */
export interface BoardMember {
  accountId: string;
  boxPublicKey: string;
  boxKeyVersion: number;
}

/** A rotated shared-board key wrapped to another member's account box key. */
export interface MemberBoardKey extends WrappedBoardKey {
  accountId: string;
  accountKeyVersion: number;
}

export interface SyncResponse {
  envelopes: Envelope[];
  deleted: string[];
  devices: Record<string, { accountId: string; kind?: DeviceKind; signPublicKey: string; revokedAt: number | null }>;
  cursor: number;
  more: boolean;
  /** The account's current box key version; newer than the device's means it must collect the new key. */
  boxKeyVersion: number;
  /** The account's boards at their current key versions; a newer one means a key to collect. */
  boards: BoardSummary[];
}

export type AppInviteState = "open" | "used" | "expired";

/** A board key version wrapped to someone: an invite's keypair, or a new account. */
export interface VersionKey {
  keyVersion: number;
  wrappedKey: string;
}

export interface AppInviteStatus {
  state: AppInviteState;
  expiresAt: number;
  /** While open: the master board and every master key version, wrapped to the invite's keypair. */
  masterBoardId?: string;
  masterKeys?: VersionKey[];
}

export interface AppInviteView {
  id: string;
  createdAt: number;
  expiresAt: number;
}

export interface MemberView {
  id: string;
  isAdmin: boolean;
  createdAt: number;
  removedAt: number | null;
  /** The app invite this person joined through; null for the admin. */
  inviteId: string | null;
  /** Devices still signed in. */
  devices: number;
  lastSeenAt: number | null;
}

export interface GroupMember {
  accountId: string;
  joinedAt: number;
  /** The account's box public key; board keys are wrapped to it. */
  boxPublicKey: string | null;
  boxKeyVersion: number;
}

export interface GroupView {
  id: string;
  keyVersion: number;
  rotationDue: boolean;
  members: GroupMember[];
}

export interface InviteView {
  boardId: string;
  nonce: string;
  sealedKeys: string;
  expiresAt: number;
  keyVersion: number;
  members: number;
  isMember: boolean;
}

/** A new group key wrapped to one member's account box key. */
export interface MemberKeyBody {
  accountId: string;
  accountKeyVersion: number;
  wrappedKey: string;
}

export interface RevokeBody {
  boxPublicKey: string;
  boxKeyVersion: number;
  /** The account key's signature on the new box key: proof the revoker has the recovery seed. */
  boxKeySignature: string;
  boardKeys: WrappedBoardKey[];
  deviceKeys: { deviceId: string; sealedKey: string }[];
  /** Rotated shared-board keys for every other member of those boards. */
  memberKeys: MemberBoardKey[];
}

export type ResolverJobStatus = "pending" | "resolved" | "failed";

/** A device anywhere on the app, as the admin panel lists it. */
export interface AdminDeviceView {
  id: string;
  accountId: string;
  kind: string;
  createdAt: number;
  lastSeenAt: number | null;
  revokedAt: number | null;
  /** Signed out by the admin, and its owner has not moved their account to new keys yet. */
  rekeyDue: boolean;
}

/** An unfinished resolver job. Anonymous: only what the resolver itself sees. */
export interface AdminResolverJob {
  id: string;
  status: "pending" | "failed";
  /** The link or name; null once the device has given up on the job. */
  query: string | null;
  attempts: number;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}

export interface AdminResolverView {
  counts: { pending: number; resolved: number; failed: number };
  jobs: AdminResolverJob[];
}

export interface AdminStorageView {
  d1: { sizeBytes: number | null; limitBytes: number; tables: { name: string; rows: number }[] };
  r2: { mapFileBytes: number | null; limitBytes: number };
}

/** A BLOB column comes back as `{ b64 }`; everything else as plain JSON. */
export type ExportValue = string | number | null | { b64: string };

export interface ResolverJobResponse {
  id: string;
  status: ResolverJobStatus;
  /** base64url sealed box; open it with `openResolverResult` and the job's reply keys. */
  sealedResult?: string;
  expiresAt: number;
}

const encoder = new TextEncoder();

/** A thin, typed client for the routes in apps/api/README.md. Every signed call carries its own signature. */
export class Api {
  private readonly origin: string;
  private readonly doFetch: (request: Request) => Promise<Response>;
  private readonly now: () => number;

  constructor(options: ApiOptions) {
    this.origin = options.origin.replace(/\/$/, "");
    this.doFetch = options.fetch ?? ((r) => fetch(r));
    this.now = options.now ?? Date.now;
  }

  private async call<T>(method: string, path: string, body: unknown, signer: Signer | null): Promise<T> {
    const text = body === undefined ? "" : JSON.stringify(body);
    const headers: Record<string, string> = {};
    if (text) headers["Content-Type"] = "application/json";
    if (signer) {
      // A page can sign its first request before anything else has loaded libsodium.
      await ready();
      Object.assign(
        headers,
        signRequest(
          { method, path, deviceId: signer.deviceId, timestamp: this.now(), body: encoder.encode(text) },
          signer.signSecretKey,
        ),
      );
    }
    // A relative URL needs a base outside the browser; same-origin requests resolve against the page.
    const base = this.origin || (typeof location === "undefined" ? "http://localhost" : location.origin);
    const request = new Request(base + path, { method, headers, ...(text ? { body: text } : {}) });

    let res: Response;
    try {
      res = await this.doFetch(request);
    } catch {
      throw new NetworkError();
    }
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      json = undefined;
    }
    if (!res.ok) {
      const code =
        typeof json === "object" && json !== null && typeof (json as { error?: unknown }).error === "string"
          ? (json as { error: string }).error
          : "http_error";
      throw new ApiError(res.status, code);
    }
    return json as T;
  }

  createAccount(
    body: {
      account: { id: string; signPublicKey: string; boxPublicKey: string };
      device: DeviceBody;
      personalBoard: { id: string; wrappedKey: string };
      /** Required for the first (admin) account; optional for invited friends. */
      keyBackup?: KeyBackupBody;
      /** The app invite id, for every account after the first. */
      invite?: string;
      /** With an invite: every master key version, re-wrapped to the new account's box key. */
      masterKeys?: VersionKey[];
    },
    signer: Signer,
  ) {
    return this.call<{ accountId: string; deviceId: string; personalBoardId: string }>("POST", "/api/accounts", body, signer);
  }

  /** Whether first-run (admin) setup is still open, i.e. no account exists yet. */
  setupStatus() {
    return this.call<{ open: boolean }>("GET", "/api/setup", undefined, null);
  }

  registerDevice(body: { accountId: string; device: DeviceBody }, signer: Signer) {
    return this.call<{ accountId: string; deviceId: string }>("POST", "/api/devices", body, signer);
  }

  fetchKeyBackup(lookup: string) {
    return this.call<{ accountId: string; backup: KeyBackup }>("POST", "/api/key-backup/fetch", { lookup }, null);
  }

  /** Replaces the backup; `accountSignature` is the account key's signature on it. */
  putKeyBackup(body: KeyBackupBody & { accountSignature: string }, signer: Signer) {
    return this.call<{ ok: true }>("PUT", "/api/key-backup", body, signer);
  }

  me(signer: Signer) {
    return this.call<MeResponse>("GET", "/api/me", undefined, signer);
  }

  putBoardKeys(boardKeys: WrappedBoardKey[], signer: Signer) {
    return this.call<{ stored: number }>("PUT", "/api/board-keys", { boardKeys }, signer);
  }

  // The Claude assistant's device.

  connectClaude(body: ClaudeDeviceBody, signer: Signer) {
    return this.call<{ deviceId: string }>("POST", "/api/claude-devices", body, signer);
  }

  putClaudeBoardKeys(deviceId: string, boardKeys: WrappedBoardKey[], signer: Signer) {
    return this.call<{ stored: number }>("PUT", `/api/claude-devices/${encodeURIComponent(deviceId)}/board-keys`, { boardKeys }, signer);
  }

  // App invites and members: admin only, except the invite status a friend's device checks.

  createAppInvite(id: string, masterKeys: VersionKey[], signer: Signer) {
    return this.call<{ id: string; expiresAt: number }>("POST", "/api/app-invites", { id, masterKeys }, signer);
  }

  listAppInvites(signer: Signer) {
    return this.call<{ invites: AppInviteView[] }>("GET", "/api/app-invites", undefined, signer);
  }

  cancelAppInvite(id: string, signer: Signer) {
    return this.call<undefined>("DELETE", `/api/app-invites/${encodeURIComponent(id)}`, undefined, signer);
  }

  appInviteStatus(id: string) {
    return this.call<AppInviteStatus>(
      "GET",
      `/api/app-invites/${encodeURIComponent(id)}/status`,
      undefined,
      null,
    );
  }

  listMembers(signer: Signer) {
    return this.call<{ members: MemberView[] }>("GET", "/api/members", undefined, signer);
  }

  /** `masterKeys` is the next master key wrapped for every member who stays, the admin included. */
  removeMember(accountId: string, body: { masterKeyVersion: number; masterKeys: MemberKeyBody[] } | undefined, signer: Signer) {
    return this.call<{ removed: string }>("POST", `/api/members/${encodeURIComponent(accountId)}/remove`, body, signer);
  }

  // The admin panel's Devices, Resolver and Data sections.

  adminDevices(signer: Signer) {
    return this.call<{ devices: AdminDeviceView[] }>("GET", "/api/admin/devices", undefined, signer);
  }

  adminRevokeDevice(deviceId: string, signer: Signer) {
    return this.call<{ revoked: string }>("POST", `/api/admin/devices/${encodeURIComponent(deviceId)}/revoke`, undefined, signer);
  }

  adminResolver(signer: Signer) {
    return this.call<AdminResolverView>("GET", "/api/admin/resolver", undefined, signer);
  }

  adminRetryJob(jobId: string, signer: Signer) {
    return this.call<{ id: string; status: "pending" }>("POST", `/api/admin/resolver/jobs/${encodeURIComponent(jobId)}/retry`, undefined, signer);
  }

  adminRetryFailedJobs(signer: Signer) {
    return this.call<{ retried: number }>("POST", "/api/admin/resolver/retry-failed", undefined, signer);
  }

  adminStorage(signer: Signer) {
    return this.call<AdminStorageView>("GET", "/api/admin/data", undefined, signer);
  }

  adminExportSchema(signer: Signer) {
    return this.call<{ tables: string[]; schema: string[] }>("GET", "/api/admin/data/export", undefined, signer);
  }

  adminExportPage(table: string, after: number, signer: Signer) {
    const query = `table=${encodeURIComponent(table)}&after=${after}`;
    return this.call<{ table: string; rows: Record<string, ExportValue>[]; next: number | null }>("GET", `/api/admin/data/export?${query}`, undefined, signer);
  }

  // Device pairing: the old device opens, reads and approves; the new device joins,
  // polls and collects. See packages/crypto/src/pairing.ts.

  openPairing(id: string, signer: Signer) {
    return this.call<{ id: string; expiresAt: number }>("POST", "/api/pairings", { id }, signer);
  }

  readPairing(id: string, signer: Signer) {
    return this.call<PairingView>("GET", `/api/pairings/${encodeURIComponent(id)}`, undefined, signer);
  }

  approvePairing(id: string, body: { authorization: string; sealedTransfer: string }, signer: Signer) {
    return this.call<{ deviceId: string }>("POST", `/api/pairings/${encodeURIComponent(id)}/approve`, body, signer);
  }

  cancelPairing(id: string, signer: Signer) {
    return this.call<undefined>("DELETE", `/api/pairings/${encodeURIComponent(id)}`, undefined, signer);
  }

  joinPairing(id: string, body: { device: Omit<DeviceBody, "authorization">; mac: string }) {
    return this.call<{ state: "joined" }>("POST", `/api/pairings/${encodeURIComponent(id)}/join`, body, null);
  }

  pairingStatus(id: string) {
    return this.call<{ state: PairingState }>("GET", `/api/pairings/${encodeURIComponent(id)}/status`, undefined, null);
  }

  collectPairing(id: string, signer: Signer) {
    return this.call<{ sealedTransfer: string }>("GET", `/api/pairings/${encodeURIComponent(id)}/transfer`, undefined, signer);
  }

  /** Revokes another device of this account and moves the account to the next box key version. */
  revokeDevice(id: string, body: RevokeBody, signer: Signer) {
    return this.call<{ revoked: string; boxKeyVersion: number }>(
      "POST",
      `/api/devices/${encodeURIComponent(id)}/revoke`,
      body,
      signer,
    );
  }

  /** The account box key sealed to this device, at the account's current version. */
  accountKey(signer: Signer) {
    return this.call<{ version: number; sealedKey: string }>("GET", "/api/me/account-key", undefined, signer);
  }

  /** The account's own group items that need an owner wrap for its Claude device. Empty without one. */
  missingOwnerWraps(signer: Signer) {
    return this.call<MissingOwnerWraps>("GET", "/api/owner-wraps/missing", undefined, signer);
  }

  putOwnerWraps(wraps: NewOwnerWrap[], signer: Signer) {
    return this.call<{ stored: string[] }>("POST", "/api/owner-wraps", { wraps }, signer);
  }

  /** `linkHashes` maps a place envelope's id to the keyed hashes of its source links. */
  pushEnvelopes(envelopes: Envelope[], signer: Signer, linkHashes?: Record<string, string[]>) {
    const body = linkHashes && Object.keys(linkHashes).length > 0 ? { envelopes, linkHashes } : { envelopes };
    return this.call<PushResponse>("POST", "/api/envelopes", body, signer);
  }

  /** Creates the master board with its first key wrapped to the admin's account. Admin only, once. */
  createMasterBoard(body: { id: string; wrappedKey: string }, signer: Signer) {
    return this.call<{ id: string; keyVersion: number }>("POST", "/api/boards/master", body, signer);
  }

  boardMembers(boardId: string, signer: Signer) {
    return this.call<{ members: BoardMember[] }>("GET", `/api/boards/${encodeURIComponent(boardId)}/members`, undefined, signer);
  }

  /** Which of these link hashes a catalogue place already has. */
  checkPlaceLinks(hashes: string[], signer: Signer) {
    return this.call<{ matches: { hash: string; placeId: string }[] }>("POST", "/api/place-links/check", { hashes }, signer);
  }

  deleteEnvelopes(ids: string[], signer: Signer) {
    return this.call<{ deleted: string[] }>("POST", "/api/envelopes/delete", { ids }, signer);
  }

  pull(since: number, signer: Signer, limit?: number) {
    const query = `since=${since}` + (limit === undefined ? "" : `&limit=${limit}`);
    return this.call<SyncResponse>("GET", `/api/sync?${query}`, undefined, signer);
  }

  // Groups: see apps/api/src/groups.ts.

  listGroups(signer: Signer) {
    return this.call<{ groups: GroupView[] }>("GET", "/api/groups", undefined, signer);
  }

  createGroup(body: { boardId: string; wrappedKey: string }, signer: Signer) {
    return this.call<{ id: string; keyVersion: number }>("POST", "/api/groups", body, signer);
  }

  createInvite(groupId: string, body: { id: string; tokenHash: string; nonce: string; sealedKeys: string }, signer: Signer) {
    return this.call<{ id: string; expiresAt: number }>(
      "POST",
      `/api/groups/${encodeURIComponent(groupId)}/invites`,
      body,
      signer,
    );
  }

  readInvite(id: string, signer: Signer) {
    return this.call<InviteView>("GET", `/api/invites/${encodeURIComponent(id)}`, undefined, signer);
  }

  acceptInvite(id: string, body: { token: string; keys: { keyVersion: number; wrappedKey: string }[] }, signer: Signer) {
    return this.call<{ boardId: string; keyVersion: number }>(
      "POST",
      `/api/invites/${encodeURIComponent(id)}/accept`,
      body,
      signer,
    );
  }

  rotateGroup(groupId: string, body: { keyVersion: number; memberKeys: MemberKeyBody[] }, signer: Signer) {
    return this.call<{ id: string; keyVersion: number }>(
      "POST",
      `/api/groups/${encodeURIComponent(groupId)}/rotate`,
      body,
      signer,
    );
  }

  leaveGroup(groupId: string, signer: Signer) {
    return this.call<{ id: string; left: true }>("POST", `/api/groups/${encodeURIComponent(groupId)}/leave`, undefined, signer);
  }

  // Resolver jobs are anonymous: these calls are never signed, so the server cannot tie a
  // job to an account. The job id is the only handle on it.

  submitResolverJob(query: string, replyPublicKey: string) {
    return this.call<ResolverJobResponse>("POST", "/api/resolver/jobs", { query, replyPublicKey }, null);
  }

  getResolverJob(id: string) {
    return this.call<ResolverJobResponse>("GET", `/api/resolver/jobs/${encodeURIComponent(id)}`, undefined, null);
  }

  /** Takes a resolved job's sealed result and drops the job; 404 once another device took it. */
  takeResolverJob(id: string) {
    return this.call<{ sealedResult: string }>("POST", `/api/resolver/jobs/${encodeURIComponent(id)}/take`, undefined, null);
  }

  deleteResolverJob(id: string) {
    return this.call<undefined>("DELETE", `/api/resolver/jobs/${encodeURIComponent(id)}`, undefined, null);
  }

  /**
   * The restaurant's name behind a Zomato share link (zomato.onelink.me), read by the Worker.
   * Fails with 422 `not_expanded` when the link names no restaurant.
   */
  zomatoLinkName(url: string) {
    return this.call<{ name: string }>("POST", "/api/resolver/expand", { url }, null);
  }

  /** Expands a short Google Maps link to the full URL; parse its coordinates on the device. */
  expandMapsLink(url: string) {
    return this.call<{ url: string }>("POST", "/api/resolver/expand", { url }, null);
  }
}

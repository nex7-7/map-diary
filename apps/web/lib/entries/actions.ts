import { CORRECTION_WINDOW_MS, type EnvelopeType, type JsonValue } from "@map-diary/crypto";
import { outletIds } from "../places/chains";
import { mergeTargets, resolvePlace } from "../places/merges";
import type { StoredItem } from "../places/items-source";
import { cleanDisplayName, readAvatar, readPayload, type AvatarPayload, type CommentPayload, type PlacePayload, type ProfilePayload, type TagDefPayload } from "../places/payloads";
import type { Status } from "../places/types";
import { nextStatusPayload } from "../places/visited";
import { oneEmoji } from "./emoji";
import { googlePlaceKey, listingKey, normaliseLink } from "./parse-input";

/**
 * Writes for the Add sheet and the place page, over the device's diary. Each opinion goes to
 * the boards the person picks (Personal when they pick none). The diary puts a catalogue
 * place on the master board itself and keeps dropped pins off it.
 */

/** The parts of the device's `Diary` these writes need. */
export interface DiaryWriter {
  readonly device: { readonly accountId: string };
  /** The boards the account is in, with group members; lets a tag fit a board its readers can all read it on. */
  readonly boards?: readonly { readonly id: string; readonly kind: "personal" | "master" | "group"; readonly memberIds?: readonly string[] }[];
  listItems(): Promise<StoredItem[]>;
  write(input: {
    type: EnvelopeType;
    placeId: string | null;
    payload: JsonValue;
    id?: string;
    boards?: readonly string[];
  }): Promise<{ id: string }>;
  remove(id: string): Promise<void>;
  /** The catalogue place that already has one of these normalised links, asked of the Worker. */
  findCataloguePlace?(links: readonly string[]): Promise<string | null>;
}

/** Board ids for an opinion; undefined lets the diary choose (Personal, or an edit's own). */
export type Boards = readonly string[] | undefined;

export interface NewPlace {
  /** A dropped pin is a private place and never enters the shared catalogue. */
  kind: "place" | "private_place";
  facts: PlacePayload;
  status: Status;
  /** Visited only: when the visit was, if not now (a place found later keeps the day it was added). */
  visitedAt?: number;
  /** Visited on a chain: the outlets the person went to. */
  outlets?: string[];
  /** Existing tag definitions to apply. */
  tagIds: string[];
  /** Tags made in the sheet: defined, then applied. */
  newTags: TagDefPayload[];
  comment: string;
  /** On a chain: the note is about every outlet. */
  commentAllOutlets?: boolean;
  /** Where the status goes, and the tags and note unless they pick their own. A dropped pin goes to all of them; a catalogue place goes where the diary puts it. */
  boards?: readonly string[];
  /** Where the tags (and any tags made here) go; the status's boards if missing. */
  tagBoards?: readonly string[];
  /** Where the note goes; the status's boards if missing. */
  commentBoards?: readonly string[];
}

// Payload types are plain JSON, but TypeScript cannot see an interface as an index signature.
const json = (v: object): JsonValue => v as JsonValue;

/** Saves a place with its status, tags and comment. Returns the place's id. */
export async function addPlace(w: DiaryWriter, input: NewPlace): Promise<string> {
  if (input.kind === "place" && input.facts.chain) {
    // An outlet of a chain: the person may have a stamp on the chain already, which it joins.
    // A Visited one is the outlet they went to.
    const place = await w.write({ type: "place", placeId: null, payload: json(input.facts) });
    await addOpinions(w, place.id, { ...input, ...(input.status === "visited" ? { outlets: [place.id] } : {}) });
    return place.id;
  }
  const { boards, tagBoards = boards, commentBoards = boards } = input;
  const defined: string[] = [];
  for (const def of input.newTags) defined.push(await defineTag(w, def, tagBoards));

  // A dropped pin goes wherever its opinions go, so everyone who can read them can read the pin
  // too (the diary keeps it off the master board). A catalogue place goes where the diary puts it.
  const pinBoards = input.kind === "private_place" ? [...new Set([...(boards ?? []), ...(tagBoards ?? []), ...(commentBoards ?? [])])] : undefined;
  const place = await w.write({ type: input.kind, placeId: null, payload: json(input.facts), ...on(pinBoards) });
  // The status goes first: tags and comments need one.
  await w.write({ type: "status", placeId: place.id, payload: nextStatusPayload(input.status, undefined, input.visitedAt, input.outlets), ...on(boards) });
  for (const tagId of new Set([...input.tagIds, ...defined])) await applyTag(w, place.id, tagId, tagBoards);
  const text = input.comment.trim();
  if (text) await w.write({ type: "comment", placeId: place.id, payload: { text, ...(input.commentAllOutlets ? { allOutlets: true } : {}) }, ...on(commentBoards) });
  return place.id;
}

/**
 * Puts this person's status, tags and note on a place that is already there (the catalogue
 * has it), instead of adding a second copy. A status they already have is kept.
 */
export async function addOpinions(w: DiaryWriter, placeId: string, input: Omit<NewPlace, "kind" | "facts">): Promise<void> {
  const { boards, tagBoards = boards, commentBoards = boards } = input;
  const hasStatus = own(w, await w.listItems(), "status", placeId).length > 0;
  if (!hasStatus) await setStatus(w, placeId, input.status, boards, input.visitedAt, input.outlets);
  else if (input.status === "visited" && input.outlets) for (const id of input.outlets) await setOutletVisited(w, placeId, id, true);
  const defined: string[] = [];
  for (const def of input.newTags) defined.push(await defineTag(w, def, tagBoards));
  for (const tagId of new Set([...input.tagIds, ...defined])) await applyTag(w, placeId, tagId, tagBoards);
  if (input.comment.trim()) await addComment(w, placeId, input.comment, commentBoards, input.commentAllOutlets === true);
}

const on = (boards: Boards) => (boards && boards.length > 0 ? { boards } : {});

/** A place's source links as the catalogue's duplicate check compares them. */
export function placeLinks(payload: JsonValue): string[] {
  return readPayload("place", payload)?.sourceLinks.map(normaliseLink) ?? [];
}

/**
 * The catalogue place with one of these links: one on this device first, then one the Worker
 * knows by its keyed link hash but this device has not synced yet. Offline, only the first.
 */
export async function findCataloguePlace(w: DiaryWriter, links: readonly string[]): Promise<string | undefined> {
  const items = await w.listItems();
  // A link of a merged duplicate finds the place it was merged into.
  const targets = mergeTargets(items);
  const local = links.map((l) => findDuplicate(items, l)).find((d) => d !== undefined);
  if (local) return resolvePlace(targets, local.id);
  if (!w.findCataloguePlace || links.length === 0) return undefined;
  const found = (await w.findCataloguePlace(links.map(normaliseLink)).catch(() => null)) ?? undefined;
  return found && resolvePlace(targets, found);
}

/**
 * A place already in the diary with the same source link, if any. Two Google Maps links for the
 * same Google place count as the same link, whatever their form (short link expanded, `cid=`,
 * `ftid=`), so a friend's own share link finds the place someone else added.
 */
export function findDuplicate(items: readonly StoredItem[], link: string): StoredItem | undefined {
  const key = normaliseLink(link);
  const google = googlePlaceKey(link);
  const listing = listingKey(link);
  return items.find((i) => {
    if (i.type !== "place" && i.type !== "private_place") return false;
    const p = readPayload(i.type, i.payload);
    return (
      p?.sourceLinks.some(
        (l) => normaliseLink(l) === key || (google !== undefined && googlePlaceKey(l) === google) || (listing !== undefined && listingKey(l) === listing),
      ) ?? false
    );
  });
}

/**
 * The place on this device that one of these links is for, with merged duplicates followed to
 * the place they were merged into. Only what this device can already read is searched, so it
 * never reveals anything the person could not see: someone's opinions on a group board stay
 * out of reach, and a dropped pin on a board they are not in is not on the device at all.
 */
export function findLocalPlace(items: readonly StoredItem[], links: readonly (string | undefined)[]): StoredItem | undefined {
  const targets = mergeTargets(items);
  for (const link of links) {
    if (!link) continue;
    const found = findDuplicate(items, link);
    if (!found) continue;
    const id = resolvePlace(targets, found.id);
    return items.find((i) => i.id === id) ?? found;
  }
  return undefined;
}

/** This person's items of a type on the place, or on any outlet of its chain. */
function own(w: DiaryWriter, items: readonly StoredItem[], type: EnvelopeType, placeId: string): StoredItem[] {
  const outlets = outletIds(items, placeId);
  return items.filter((i) => i.type === type && i.placeId !== null && outlets.includes(i.placeId) && i.authorId === w.device.accountId);
}

async function requireStatus(w: DiaryWriter, placeId: string): Promise<StoredItem[]> {
  const items = await w.listItems();
  if (own(w, items, "status", placeId).length === 0) {
    throw new EntryError("Mark it Want to or Visited before tagging or commenting.");
  }
  return items;
}

/**
 * Sets this person's status, editing their existing status item if there is one. Given
 * boards, the status moves to them; otherwise it keeps its own (Personal if new). A chain
 * has one status per person, kept on the outlet it was first set on. A place that stays
 * Visited keeps its visit date unless `visitedAt` gives a new one.
 */
export async function setStatus(w: DiaryWriter, placeId: string, status: Status, boards?: Boards, visitedAt?: number, outlets?: readonly string[]): Promise<void> {
  const mine = own(w, await w.listItems(), "status", placeId);
  const latest = mine.reduce<StoredItem | undefined>((a, b) => (!a || b.updatedAt > a.updatedAt ? b : a), undefined);
  const payload = nextStatusPayload(status, latest, visitedAt, outlets);
  await w.write({ type: "status", placeId: latest?.placeId ?? placeId, payload, ...(latest ? { id: latest.id } : {}), ...on(boards) });
  // A sync race can leave two; keep one.
  for (const extra of mine) if (extra !== latest) await w.remove(extra.id);
}

/**
 * Moves this person's status to new boards, and takes along their tags and comments on the
 * place that were on the same boards as the status (they followed it). A tag or comment they
 * gave boards of its own stays where it is, and so does a tag whose definition can't be read
 * on the new boards and isn't theirs to widen. Returns how many were left behind that way.
 */
export async function moveStamp(
  w: DiaryWriter,
  placeId: string,
  status: Status,
  boards: readonly string[],
  /** Whether a tag's definition can be read on a board, beyond what the diary's own boards show. See `tagFit`. */
  tagVisibleOn?: (tagId: string, boardId: string) => boolean,
): Promise<number> {
  const items = await w.listItems();
  const mine = own(w, items, "status", placeId);
  const latest = mine.reduce<StoredItem | undefined>((a, b) => (!a || b.updatedAt > a.updatedAt ? b : a), undefined);
  const before = latest?.boardIds ?? [];
  await setStatus(w, placeId, status, boards);
  if (!latest || sameBoards(before, boards)) return 0;

  let kept = 0;
  for (const item of [...own(w, items, "tag", placeId), ...own(w, items, "comment", placeId)]) {
    if (!sameBoards(item.boardIds, before)) continue;
    if (item.type === "tag") {
      const tagId = readPayload("tag", item.payload)?.tagId;
      const def = items.find((i) => i.id === tagId && i.type === "tag_def");
      if (def && tagId) {
        const missing = boards.filter((b) => !readableOn(w, def.boardIds, b) && !tagVisibleOn?.(tagId, b));
        if (missing.length > 0) {
          if (def.authorId !== w.device.accountId) {
            kept++;
            continue;
          }
          await w.write({ type: "tag_def", placeId: null, payload: def.payload, id: def.id, boards: [...def.boardIds, ...missing] });
        }
      }
    }
    await w.write({ type: item.type, placeId: item.placeId, payload: item.payload, id: item.id, boards });
  }
  return kept;
}

/**
 * Whether something posted to `postedTo` can be read by everyone on `boardId`: posted there,
 * posted Public, or every member of that board can read one of the boards it is on. The same
 * rule as `tagFit` on the place page, from the diary's own board list.
 */
function readableOn(w: DiaryWriter, postedTo: readonly string[], boardId: string): boolean {
  if (postedTo.includes(boardId)) return true;
  const ring = w.boards ?? [];
  const reached = ring.filter((b) => postedTo.includes(b.id));
  if (reached.some((b) => b.kind === "master")) return true;
  const target = ring.find((b) => b.id === boardId);
  if (!target || target.kind === "master") return false;
  const readers = (b: (typeof ring)[number]) => (b.kind === "personal" ? [w.device.accountId] : (b.memberIds ?? []));
  const members = readers(target);
  return members.length > 0 && members.every((m) => reached.some((b) => readers(b).includes(m)));
}

const sameBoards = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/**
 * Marks one outlet of a chain as visited by this person, or not. Marking one when their stamp
 * is Want to (or missing) stamps the chain Visited at that outlet (a new stamp on `boards`). The last visited outlet
 * can't be unmarked: changing the stamp to Want to does that. Outlets the status names that
 * are no longer in the chain are dropped.
 */
export async function setOutletVisited(w: DiaryWriter, placeId: string, outletId: string, been: boolean, boards?: Boards): Promise<void> {
  const items = await w.listItems();
  const outlets = outletIds(items, placeId);
  if (!outlets.includes(outletId)) throw new EntryError("That location isn't part of this place any more. Reload the page.");
  const mine = own(w, items, "status", placeId);
  const latest = mine.reduce<StoredItem | undefined>((a, b) => (!a || b.updatedAt > a.updatedAt ? b : a), undefined);
  const before = latest ? readPayload("status", latest.payload) : undefined;
  if (before?.status !== "visited") {
    if (!been) return;
    // A new stamp goes where the person picked; an existing one keeps its boards.
    await setStatus(w, placeId, "visited", latest ? undefined : boards, undefined, [outletId]);
    return;
  }
  const named = (before.outlets ?? [latest!.placeId ?? placeId]).filter((id) => outlets.includes(id));
  const current = named.length > 0 ? named : outlets;
  const next = been ? [...new Set([...current, outletId])] : current.filter((id) => id !== outletId);
  if (next.length === 0) throw new EntryError("You've been to at least one location. To take the stamp off, change it to Want to.");
  if (next.length === current.length && next.every((id) => current.includes(id)) && before.outlets) return;
  await setStatus(w, placeId, "visited", undefined, undefined, next);
}

/** Earliest visit date accepted. */
const VISITED_FROM = Date.UTC(1950, 0, 1);

/**
 * Changes the day this person visited the place. Their status must already be Visited; it
 * keeps its boards. A day in the future is refused.
 */
export async function setVisitedDate(w: DiaryWriter, placeId: string, visitedAt: number, now: number = Date.now()): Promise<void> {
  if (!Number.isFinite(visitedAt) || visitedAt < VISITED_FROM) throw new EntryError("Pick the day you went.");
  // A day later than today, wherever the person is: allow for time zones ahead of the device.
  if (visitedAt > now + 14 * 3_600_000) throw new EntryError("That day hasn't happened yet. Pick the day you went.");
  const mine = own(w, await w.listItems(), "status", placeId);
  const latest = mine.reduce<StoredItem | undefined>((a, b) => (!a || b.updatedAt > a.updatedAt ? b : a), undefined);
  if (!latest || readPayload("status", latest.payload)?.status !== "visited") throw new EntryError("Mark it Visited first.");
  await setStatus(w, placeId, "visited", undefined, Math.round(visitedAt));
}

/**
 * Applies a tag. A tag opinion only goes where its definition can be read, so applying one of
 * this person's own tags somewhere new widens the definition to match; someone else's tag
 * cannot be widened, and is refused.
 */
export async function applyTag(
  w: DiaryWriter,
  placeId: string,
  tagId: string,
  boards?: Boards,
  /** Whether the definition can be read on a board, beyond what the diary's own boards show. See `tagFit`. */
  visibleOn?: (boardId: string) => boolean,
): Promise<void> {
  const items = await requireStatus(w, placeId);
  const def = items.find((i) => i.id === tagId && i.type === "tag_def");
  const wanted = boards && boards.length > 0 ? boards : undefined;
  if (def && wanted) {
    const missing = wanted.filter((b) => !readableOn(w, def.boardIds, b) && !visibleOn?.(b));
    if (missing.length > 0) {
      if (def.authorId !== w.device.accountId) throw new EntryError("That tag isn't shared on the boards you picked. Widen the tag's boards first.");
      await w.write({ type: "tag_def", placeId: null, payload: def.payload, id: def.id, boards: [...def.boardIds, ...missing] });
    }
  }
  const already = own(w, items, "tag", placeId).some((i) => readPayload("tag", i.payload)?.tagId === tagId);
  if (!already) await w.write({ type: "tag", placeId, payload: { tagId }, ...on(wanted) });
}

/** Removes every tag opinion of this person applying `tagId` to the place (or any outlet of its chain). */
export async function unapplyTag(w: DiaryWriter, placeId: string, tagId: string): Promise<void> {
  for (const i of own(w, await w.listItems(), "tag", placeId)) {
    if (readPayload("tag", i.payload)?.tagId === tagId) await w.remove(i.id);
  }
}

/** Defines a tag on the given boards (Personal by default). Returns its id. */
export async function defineTag(w: DiaryWriter, def: TagDefPayload, boards?: Boards): Promise<string> {
  const clean = cleanTag(def);
  if (!clean.name) throw new EntryError("A tag needs a name.");
  return (await w.write({ type: "tag_def", placeId: null, payload: json(clean), ...on(boards) })).id;
}

export async function editTag(w: DiaryWriter, id: string, def: TagDefPayload): Promise<void> {
  const clean = cleanTag(def);
  if (!clean.name) throw new EntryError("A tag needs a name.");
  await w.write({ type: "tag_def", placeId: null, payload: json(clean), id });
}

/** Adds a comment. On a chain, `allOutlets` makes it about every outlet rather than `placeId`'s. */
export async function addComment(w: DiaryWriter, placeId: string, text: string, boards?: Boards, allOutlets = false): Promise<void> {
  const payload: CommentPayload = { text: text.trim(), ...(allOutlets ? { allOutlets: true as const } : {}) };
  if (!payload.text) throw new EntryError("A comment needs some text.");
  await requireStatus(w, placeId);
  await w.write({ type: "comment", placeId, payload: json(payload), ...on(boards) });
}

/**
 * Rewrites a comment's text. On a chain, `about` also changes what it is about: "all" for every
 * location, or one outlet's place id; left out, it keeps its scope. The Worker never lets an
 * item change place, so moving it to another outlet writes it there afresh (same boards, same
 * day written) and then deletes the old one.
 */
export async function editComment(w: DiaryWriter, id: string, placeId: string, text: string, about?: string): Promise<void> {
  const items = await w.listItems();
  const prior = items.find((i) => i.id === id);
  const before = prior ? readPayload("comment", prior.payload) : undefined;
  const at = prior?.placeId ?? placeId;
  let target = at;
  let allOutlets = before?.allOutlets === true;
  if (about === "all") allOutlets = true;
  else if (about !== undefined) {
    if (!outletIds(items, at).includes(about)) throw new EntryError("That location isn't part of this place any more. Reload the page.");
    target = about;
    allOutlets = false;
  }
  // A moved comment keeps the day it was first written.
  const writtenAt = before?.writtenAt ?? (target !== at ? prior?.createdAt : undefined);
  const payload: CommentPayload = {
    text: text.trim(),
    ...(allOutlets ? { allOutlets: true as const } : {}),
    ...(writtenAt !== undefined ? { writtenAt } : {}),
  };
  if (!payload.text) throw new EntryError("A comment needs some text.");
  if (target === at) {
    await w.write({ type: "comment", placeId: at, payload: json(payload), id });
    return;
  }
  if (!prior || prior.authorId !== w.device.accountId) throw new EntryError("Only your own comments can be moved.");
  await w.write({ type: "comment", placeId: target, payload: json(payload), boards: prior.boardIds });
  await w.remove(id);
}

/** Removes one of this person's own opinions. Nobody can remove someone else's. */
export async function removeOpinion(w: DiaryWriter, id: string): Promise<void> {
  await w.remove(id);
}

/**
 * Rewrites a place's facts. Only its author can, and a place never changes kind. Once a
 * catalogue place is written, the Worker accepts new facts only from the admin.
 */
export async function updateFacts(w: DiaryWriter, place: StoredItem, facts: PlacePayload): Promise<void> {
  if (place.type !== "place" && place.type !== "private_place") throw new EntryError("That isn't a place.");
  await w.write({ type: place.type, placeId: place.placeId, payload: json(facts), id: place.id });
}

/**
 * Whether this person may change a catalogue place's facts: the admin always; whoever added it
 * while correcting a wrong match, for CORRECTION_WINDOW_MS and while nobody else has put
 * anything on it. The Worker checks the same, and also counts what this device cannot see.
 */
export function canChangeFacts(items: readonly StoredItem[], placeId: string, me: string, isAdmin: boolean, now = Date.now()): boolean {
  const place = items.find((i) => i.id === placeId);
  if (!place || place.type !== "place") return false;
  if (isAdmin) return true;
  if (place.authorId !== me || place.createdAt > now || now - place.createdAt >= CORRECTION_WINDOW_MS) return false;
  return !items.some((i) => i.placeId === placeId && i.authorId !== me);
}

/**
 * Takes a place off this person's list: deletes their own status, tags and comments on it (on
 * every outlet of its chain, and on duplicates merged into it). The place and everyone else's
 * notes stay.
 */
export async function removeFromList(w: DiaryWriter, placeId: string): Promise<void> {
  const items = await w.listItems();
  const outlets = outletIds(items, placeId);
  for (const i of items) {
    if (i.authorId !== w.device.accountId || i.placeId === null || !outlets.includes(i.placeId)) continue;
    if (i.type === "status" || i.type === "tag" || i.type === "comment") await w.remove(i.id);
  }
}

/**
 * Deletes a place this person wrote, with their own opinions on it. Other people's opinions
 * are never touched: there is no moderation.
 */
export async function deletePlace(w: DiaryWriter, placeId: string): Promise<void> {
  const items = await w.listItems();
  for (const i of items) {
    if (i.placeId === placeId && i.authorId === w.device.accountId) await w.remove(i.id);
  }
  await w.remove(placeId);
}

/**
 * Sets how this person appears to everyone: one profile item on the master board, edited in
 * place. `avatar` replaces their picture, `null` removes it, and leaving it out keeps it.
 * Returns the profile as saved.
 */
export async function setProfile(
  w: DiaryWriter,
  profile: { name: string; avatar?: AvatarPayload | null },
  masterBoardId: string,
): Promise<ProfilePayload> {
  const name = cleanDisplayName(profile.name);
  if (!name) throw new EntryError("A name needs at least one letter.");
  const mine = (await w.listItems()).filter((i) => i.type === "profile" && i.authorId === w.device.accountId);
  const latest = mine.reduce<StoredItem | undefined>((a, b) => (!a || b.updatedAt > a.updatedAt ? b : a), undefined);
  const kept = profile.avatar === undefined && latest ? readPayload("profile", latest.payload)?.avatar : undefined;
  const avatar = profile.avatar === undefined ? kept : profile.avatar === null ? undefined : readAvatar(json(profile.avatar));
  if (profile.avatar && !avatar) throw new EntryError("That picture could not be used. Try a smaller photo or another emoji.");
  const payload: ProfilePayload = avatar ? { name, avatar } : { name };
  await w.write({ type: "profile", placeId: null, payload: json(payload), boards: [masterBoardId], ...(latest ? { id: latest.id } : {}) });
  for (const extra of mine) if (extra !== latest) await w.remove(extra.id);
  return payload;
}

/** Sets this person's display name and keeps their picture. Returns the name as saved. */
export async function setDisplayName(w: DiaryWriter, name: string, masterBoardId: string): Promise<string> {
  return (await setProfile(w, { name }, masterBoardId)).name;
}

function cleanTag(def: TagDefPayload): TagDefPayload {
  return { name: def.name.trim().slice(0, 40), emoji: oneEmoji(def.emoji), description: def.description.trim().slice(0, 280) };
}

/** A write refused for a reason the person can fix; the message is shown as is. */
export class EntryError extends Error {
  override name = "EntryError";
}

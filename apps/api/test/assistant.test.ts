// The Claude assistant's MCP tools, end to end: the owner connects Claude from their device,
// then the connector calls the real Worker with its secret, against a local D1.
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { deriveAccount, generateIdentity, generateRecoveryPhrase, randomId, ready, wrapKeyForMember, type JsonValue } from "@map-diary/crypto";
import { Hono } from "hono";
import { assistantRoutes, unlockStored } from "../src/assistant";
import { claudeMayCall } from "../src/auth";
import {
  Api,
  Diary,
  MemoryStorage,
  acceptGroupInvite,
  connectClaude,
  createGroup,
  createGroupInvite,
  masterBoardOf,
  prepareSetup,
  type DeviceState,
} from "@map-diary/sync";

await ready();

const ORIGIN = "https://map.snehilsinha.com";
const api = new Api({ origin: ORIGIN, fetch: (r) => exports.default.fetch(r) });
const placeLinks = (payload: JsonValue) => {
  const links = (payload as { sourceLinks?: unknown }).sourceLinks;
  return Array.isArray(links) ? links.filter((l): l is string => typeof l === "string") : [];
};

let owner: DeviceState;
let ownerDiary: Diary;
let secret: string;
let claudeDeviceId: string;

/** A friend's account with one web device, inserted directly (only the first account signs up). */
async function makeAccount(): Promise<DeviceState> {
  const account = deriveAccount(generateRecoveryPhrase().seed);
  const box = account.accountBoxKeys(1);
  const personal = account.personalBoardKey(1);
  const identity = generateIdentity();
  const deviceId = randomId();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO accounts (id, created_at, sign_public_key, box_public_key, box_key_version) VALUES (?, ?, ?, ?, 1)",
    ).bind(account.accountId, now, account.accountKeys.signPublicKey, box.publicKey),
    env.DB.prepare(
      "INSERT INTO devices (id, account_id, kind, sign_public_key, box_public_key, created_at) VALUES (?, ?, 'web', ?, ?, ?)",
    ).bind(deviceId, account.accountId, identity.signPublicKey, identity.boxPublicKey, now),
    env.DB.prepare("INSERT INTO boards (id, kind, owner_account_id, created_at) VALUES (?, 'personal', ?, ?)").bind(personal.boardId, account.accountId, now),
    env.DB.prepare("INSERT INTO board_members (board_id, account_id, joined_at) VALUES (?, ?, ?)").bind(personal.boardId, account.accountId, now),
    env.DB.prepare(
      "INSERT INTO board_keys (board_id, key_version, account_id, account_key_version, wrapped_key, created_at) VALUES (?, 1, ?, 1, ?, ?)",
    ).bind(personal.boardId, account.accountId, wrapKeyForMember(personal.key, box.publicKey), now),
  ]);
  return {
    v: 2,
    accountId: account.accountId,
    deviceId,
    kind: "web",
    identity,
    accountBox: box,
    personalBoardId: personal.boardId,
    boardKeys: [personal],
    createdAt: now,
  };
}

let rpcId = 0;
type Fetch = (r: Request) => Promise<Response>;
const worker: Fetch = (r) => exports.default.fetch(r);
async function rpc(method: string, params: unknown = {}, auth: { path?: string; bearer?: string } = { bearer: secret }, fetch = worker) {
  return fetch(
    new Request(`${ORIGIN}/api/claude/mcp${auth.path ? `/${auth.path}` : ""}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(auth.bearer ? { Authorization: `Bearer ${auth.bearer}` } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    }),
  );
}

type Answer = { text: string; isError: boolean; value: Record<string, unknown> };
async function call(name: string, args: Record<string, unknown> = {}, fetch = worker): Promise<Answer> {
  const res = await rpc("tools/call", { name, arguments: args }, { bearer: secret }, fetch);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> } };
  return { text: body.result.content[0]!.text, isError: body.result.isError === true, value: body.result.structuredContent ?? {} };
}

describe("the Claude assistant's MCP tools", () => {
  let cafeId: string;

  it("sets up an owner with a master board and a Claude device", async () => {
    const setup = await prepareSetup({ passphrase: "vada pav at kirti college", kdf: { opsLimit: 1, memLimit: 8 << 20 } });
    owner = await setup.complete(api);
    ownerDiary = new Diary(owner, new MemoryStorage(), api, { placeLinks });
    await ownerDiary.sync();
    owner = ownerDiary.device;
    expect(masterBoardOf(owner)).toBeDefined();
    const connected = await connectClaude(api, owner);
    secret = connected.connectorSecret;
    claudeDeviceId = connected.deviceId;
  });

  it("speaks MCP and refuses a wrong secret", async () => {
    const init = await rpc("initialize", { protocolVersion: "2025-06-18" });
    expect(((await init.json()) as { result: { serverInfo: { name: string } } }).result.serverInfo.name).toBe("map-diary");
    const list = (await (await rpc("tools/list")).json()) as { result: { tools: { name: string }[] } };
    expect(list.result.tools.map((t) => t.name)).toEqual([
      "search_places",
      "get_place",
      "list_tags",
      "add_place",
      "set_chain",
      "set_status",
      "add_tag",
      "add_comment",
    ]);
    expect((await rpc("tools/list", {}, { bearer: "wrong" })).status).toBe(401);
    expect((await rpc("tools/list", {}, {})).status).toBe(401);
    // The secret is never accepted in the URL.
    expect((await rpc("tools/list", {}, { path: secret })).status).not.toBe(200);
  });

  it("adds a checked place to the catalogue, with the status on Personal by default", async () => {
    const outside = await call("add_place", { name: "Somewhere", category: "beach", location: { lat: 28.6, lng: 77.2 } });
    expect(outside).toMatchObject({ isError: true });
    expect(outside.text).toMatch(/inside Mumbai/);

    const added = await call("add_place", {
      name: "Café Madras",
      category: "restaurant",
      location: { lat: 19.0269, lng: 72.8553 },
      cuisine: "South Indian",
      signatureDish: { rule: "starters", section: "Starters", chicken: false, dishes: [{ name: "Rasam vada", priceInr: 120 }, { name: "Medu vada", priceInr: 100 }] },
      sourceLinks: ["https://maps.app.goo.gl/madras?g_st=iw"],
      comment: "Go before 9 on a Sunday",
    });
    expect(added.isError).toBe(false);
    expect(added.value).toMatchObject({ status: "want", boards: ["personal"] });
    cafeId = added.value.placeId as string;

    // The owner's phone reads what Claude wrote, signed by the Claude device.
    await ownerDiary.sync();
    expect(ownerDiary.skipped).toEqual([]);
    const items = await ownerDiary.listItems();
    const place = items.find((i) => i.id === cafeId)!;
    expect(place.boardIds).toEqual([masterBoardOf(owner)!.id]);
    const status = items.find((i) => i.type === "status" && i.placeId === cafeId)!;
    expect(status).toMatchObject({ boardIds: [owner.personalBoardId], payload: { status: "want" }, viaClaude: true });
    expect(place.viaClaude).toBe(true);
    const rows = await env.DB.prepare("SELECT DISTINCT device_id FROM envelopes WHERE place_id = ? OR id = ?").bind(cafeId, cafeId).all();
    expect(rows.results).toEqual([{ device_id: claudeDeviceId }]);
  });

  it("refuses a duplicate link and points at the place already there", async () => {
    const dup = await call("add_place", {
      name: "Cafe Madras",
      category: "restaurant",
      location: { lat: 19.0269, lng: 72.8553 },
      sourceLinks: ["https://maps.app.goo.gl/madras"],
    });
    expect(dup.isError).toBe(true);
    expect(dup.text).toContain(cafeId);
  });

  it("searches and lists places, and reads one with its opinions", async () => {
    const other = await ownerDiary.write({
      type: "place",
      placeId: null,
      payload: { name: "Juhu Beach", category: "beach", location: { lat: 19.09, lng: 72.82 }, sourceLinks: [] },
    });
    await ownerDiary.write({ type: "status", placeId: other.id, payload: { status: "visited" }, boards: [masterBoardOf(owner)!.id] });
    await ownerDiary.sync();

    const byName = await call("search_places", { query: "cafe" });
    expect((byName.value.places as { id: string; myStatus: string }[]).map((p) => [p.id, p.myStatus])).toEqual([[cafeId, "want"]]);
    const byDish = await call("search_places", { query: "rasam" });
    expect(byDish.value.total).toBe(1);
    const visited = await call("search_places", { status: "visited" });
    expect((visited.value.places as { name: string }[]).map((p) => p.name)).toEqual(["Juhu Beach"]);
    const none = await call("search_places", { status: "none" });
    expect(none.value.total).toBe(0);

    const got = await call("get_place", { placeId: cafeId });
    expect(got.value.place).toMatchObject({ name: "Café Madras", myStatus: "want", cuisine: "South Indian" });
    const opinions = got.value.opinions as { kind: string; viaClaude: boolean; mine: boolean; boards: string[] }[];
    expect(opinions.map((o) => o.kind).sort()).toEqual(["comment", "status"]);
    expect(opinions.every((o) => o.viaClaude && o.mine && o.boards[0] === "personal")).toBe(true);

    expect(await call("get_place", { placeId: "nope" })).toMatchObject({ isError: true });
  });

  it("changes the status in place, and refuses the old public board", async () => {
    const pub = await call("set_status", { placeId: cafeId, status: "visited", boards: ["public"] });
    expect(pub).toMatchObject({ isError: true });
    expect(pub.text).toMatch(/no public board/);
    const set = await call("set_status", { placeId: cafeId, status: "visited" });
    expect(set.value).toMatchObject({ status: "visited", boards: ["personal"] });
    await ownerDiary.sync();
    const statuses = (await ownerDiary.listItems()).filter((i) => i.type === "status" && i.placeId === cafeId);
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toMatchObject({ boardIds: [owner.personalBoardId], payload: { status: "visited" } });
  });

  it("sets the day of a visit, and keeps it when the status is written again", async () => {
    const dated = await call("set_status", { placeId: cafeId, status: "visited", visitedOn: "2026-10-05" });
    expect(dated.value).toMatchObject({ status: "visited", visitedOn: "2026-10-05", boards: ["personal"] });
    const visitedAt = Date.UTC(2026, 9, 5, 6, 30);
    expect((await call("set_status", { placeId: cafeId, status: "visited" })).isError).toBe(false);
    await ownerDiary.sync();
    const [status] = (await ownerDiary.listItems()).filter((i) => i.type === "status" && i.placeId === cafeId);
    expect(status?.payload).toEqual({ status: "visited", visitedAt });
    const got = await call("get_place", { placeId: cafeId });
    expect((got.value.opinions as { kind: string; visitedAt?: string }[]).find((o) => o.kind === "status")?.visitedAt).toBe(new Date(visitedAt).toISOString());

    expect((await call("set_status", { placeId: cafeId, status: "visited", visitedOn: "2999-01-01" })).isError).toBe(true);
    expect((await call("set_status", { placeId: cafeId, status: "visited", visitedOn: "5 Oct" })).isError).toBe(true);
    expect((await call("set_status", { placeId: cafeId, status: "want", visitedOn: "2026-10-05" })).isError).toBe(true);
  });

  it("tags with a new or existing tag, and refuses the old public board", async () => {
    const made = await call("add_tag", { placeId: cafeId, newTag: { name: "Breakfast", emoji: "🍳" } });
    expect(made.isError).toBe(false);
    const tags = await call("list_tags");
    const breakfast = (tags.value.tags as { id: string; name: string; boards: string[] }[]).find((t) => t.name === "Breakfast")!;
    expect(breakfast.boards).toEqual(["personal"]);

    const again = await call("add_tag", { placeId: cafeId, tagId: breakfast.id });
    expect(again.value.note).toBe("Already tagged.");
    expect(await call("add_tag", { placeId: cafeId, tagId: breakfast.id, boards: ["public"] })).toMatchObject({ isError: true });
    await ownerDiary.sync();
    const tagged = (await ownerDiary.listItems()).filter((i) => i.type === "tag" && i.placeId === cafeId);
    expect(tagged).toHaveLength(1);
    expect(tagged[0]!.boardIds).toEqual([owner.personalBoardId]);
  });

  it("keeps opinions on a dropped pin to the boards the pin is on", async () => {
    const pin = await ownerDiary.write({
      type: "private_place",
      placeId: null,
      payload: { name: "Secret vada pav", category: "restaurant", location: { lat: 19.02, lng: 72.84 }, sourceLinks: [] },
    });
    await ownerDiary.sync();
    const publicStatus = await call("set_status", { placeId: pin.id, status: "want", boards: ["public"] });
    expect(publicStatus).toMatchObject({ isError: true });
    expect(publicStatus.text).toMatch(/no public board/);
    expect((await call("set_status", { placeId: pin.id, status: "want" })).value).toMatchObject({ boards: ["personal"] });
    expect((await call("add_comment", { placeId: pin.id, text: "Best chutney", boards: ["personal", "public"] })).isError).toBe(true);
    expect((await call("add_comment", { placeId: pin.id, text: "Best chutney" })).isError).toBe(false);
  });

  it("needs a status before tagging or commenting", async () => {
    const bare = await ownerDiary.write({
      type: "place",
      placeId: null,
      payload: { name: "Prithvi Cafe", category: "cafe-bar", location: { lat: 19.105, lng: 72.826 }, sourceLinks: [] },
    });
    await ownerDiary.sync();
    const refused = await call("add_comment", { placeId: bare.id, text: "Irish coffee" });
    expect(refused).toMatchObject({ isError: true });
    expect(refused.text).toMatch(/set_status/);
  });

  it("treats a merged duplicate as the place it was merged into", async () => {
    const master = masterBoardOf(owner)!.id;
    const dupFacts = { name: "Cafe Madras Matunga", category: "restaurant", location: { lat: 19.027, lng: 72.855 }, sourceLinks: ["https://example.com/madras-2"] };
    const dup = await ownerDiary.write({ type: "place", placeId: null, payload: dupFacts });
    const note = await ownerDiary.write({ type: "comment", placeId: dup.id, payload: { text: "filter coffee" }, boards: [master] });
    await ownerDiary.sync();
    // What the admin's Merge does: the duplicate points at the kept place, which lists it.
    const kept = (await ownerDiary.getItem(cafeId))!;
    await ownerDiary.write({ id: dup.id, type: "place", placeId: null, payload: { ...dupFacts, mergedInto: cafeId } });
    await ownerDiary.write({ id: cafeId, type: "place", placeId: null, payload: { ...(kept.payload as Record<string, JsonValue>), mergedFrom: [dup.id] } });
    await ownerDiary.sync();
    expect(ownerDiary.skipped).toEqual([]);

    const found = await call("search_places", { query: "madras" });
    expect((found.value.places as { id: string }[]).map((p) => p.id)).toEqual([cafeId]);
    const viaDup = await call("get_place", { placeId: dup.id });
    expect((viaDup.value.place as { id: string }).id).toBe(cafeId);
    expect((viaDup.value.opinions as { id: string }[]).map((o) => o.id)).toContain(note.id);
  });

  it("treats a chain's outlets as one place, with one status", async () => {
    const chain = { id: "chain-cartel", name: "The Bombay Cartel" };
    const outlet = (area: string, lat: number) => ({
      name: "The Bombay Cartel",
      category: "cafe-bar",
      address: `${area}, Mumbai 400013`,
      location: { lat, lng: 72.83 },
      sourceLinks: [],
      chain,
    });
    const parel = await ownerDiary.write({ type: "place", placeId: null, payload: outlet("Lower Parel", 19.0) });
    const bandra = await ownerDiary.write({ type: "place", placeId: null, payload: outlet("Bandra West", 19.06) });
    await ownerDiary.write({ type: "status", placeId: parel.id, payload: { status: "want" } });
    await ownerDiary.sync();

    const found = await call("search_places", { query: "cartel" });
    const places = found.value.places as { id: string; myStatus: string | null; outlets?: { id: string }[] }[];
    expect(places).toHaveLength(1);
    expect(places[0]!.myStatus).toBe("want");
    expect(places[0]!.outlets?.map((o) => o.id).sort()).toEqual([parel.id, bandra.id].sort());
    expect((await call("search_places", { query: "bandra cartel" })).value.places).toMatchObject([{ myStatus: "want" }]);
    expect((await call("search_places", { query: "cartel", status: "none" })).value.total).toBe(0);

    // Through the other outlet: the same status changes, and tagging needs no second one.
    expect((await call("get_place", { placeId: bandra.id })).value.place).toMatchObject({ myStatus: "want" });
    expect((await call("set_status", { placeId: bandra.id, status: "visited" })).isError).toBe(false);
    expect((await call("add_comment", { placeId: bandra.id, text: "Bandra one is quieter" })).isError).toBe(false);
    await ownerDiary.sync();
    const statuses = (await ownerDiary.listItems()).filter((i) => i.type === "status" && (i.placeId === parel.id || i.placeId === bandra.id));
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toMatchObject({ placeId: parel.id, payload: { status: "visited" } });
  });

  it("adds a chain's outlets as one place, joining the chain by name", async () => {
    const outlet = (area: string, lat: number, extra: Record<string, unknown> = {}) => ({
      name: "Burma Burma",
      category: "restaurant",
      address: `${area}, Mumbai`,
      location: { lat, lng: 72.83 },
      sourceLinks: [`https://maps.app.goo.gl/burma-${area.toLowerCase().replace(/\W+/g, "-")}`],
      chain: "Burma Burma",
      ...extra,
    });
    const fort = await call("add_place", outlet("Fort", 18.93));
    expect(fort.value).toMatchObject({ chain: "Burma Burma", status: "want" });
    const bandra = await call("add_place", outlet("Bandra West", 19.06, { chain: "burma  burma", status: "visited" }));
    expect(bandra.value).toMatchObject({ chain: "Burma Burma", status: "visited", boards: ["personal"] });

    await ownerDiary.sync();
    expect(ownerDiary.skipped).toEqual([]);
    const items = await ownerDiary.listItems();
    const chains = [fort, bandra].map((r) => (items.find((i) => i.id === r.value.placeId)!.payload as { chain?: { id: string; name: string } }).chain);
    expect(chains[0]).toEqual(chains[1]);
    expect(chains[0]?.name).toBe("Burma Burma");
    // One status for the chain: Visited, on Personal.
    const ids = [fort.value.placeId, bandra.value.placeId];
    const statuses = items.filter((i) => i.type === "status" && ids.includes(i.placeId));
    expect(statuses).toHaveLength(1);
    expect(statuses[0]!.payload).toMatchObject({ status: "visited" });
    expect(statuses[0]!.boardIds).toEqual([owner.personalBoardId]);

    const found = await call("search_places", { query: "burma" });
    expect(found.value.places).toMatchObject([{ chain: "Burma Burma", myStatus: "visited" }]);
    expect((found.value.places as { outlets: unknown[] }[])[0]!.outlets).toHaveLength(2);
  });

  it("puts places Claude added into a chain, and takes them out", async () => {
    const add = (area: string, lat: number, status: string, boards: string[]) =>
      call("add_place", {
        name: `Pa Pa Ya ${area}`,
        category: "restaurant",
        location: { lat, lng: 72.84 },
        sourceLinks: [`https://maps.app.goo.gl/papaya-${area.toLowerCase()}`],
        status,
        boards,
      });
    const bkc = await add("BKC", 19.06, "want", ["personal"]);
    const powai = await add("Powai", 19.12, "visited", ["personal"]);
    const ids = [bkc.value.placeId as string, powai.value.placeId as string];

    const first = await call("set_chain", { placeId: ids[0], chain: "Pa Pa Ya" });
    expect(first.value).toMatchObject({ chain: "Pa Pa Ya", myStatus: "want" });
    const second = await call("set_chain", { placeId: ids[1], chain: "pa pa ya" });
    expect(second.value).toMatchObject({ chain: "Pa Pa Ya", myStatus: "visited" });
    expect((second.value.outlets as { id: string }[]).map((o) => o.id).sort()).toEqual([...ids].sort());

    await ownerDiary.sync();
    expect(ownerDiary.skipped).toEqual([]);
    let items = await ownerDiary.listItems();
    const facts = ids.map((id) => items.find((i) => i.id === id)!.payload as { chain?: { id: string }; sourceLinks: string[] });
    expect(facts[0]!.chain?.id).toBeDefined();
    expect(facts[0]!.chain?.id).toBe(facts[1]!.chain?.id);
    expect(facts[1]!.sourceLinks).toEqual(["https://maps.app.goo.gl/papaya-powai"]);
    const statuses = items.filter((i) => i.type === "status" && ids.includes(i.placeId!));
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toMatchObject({ placeId: ids[1], payload: { status: "visited" } });
    expect(statuses[0]!.boardIds).toEqual([owner.personalBoardId]);
    expect((await call("search_places", { query: "pa pa ya" })).value.total).toBe(1);

    // The duplicate check still holds per outlet.
    const dup = await call("add_place", { name: "Pa Pa Ya", category: "restaurant", location: { lat: 19.06, lng: 72.84 }, sourceLinks: ["https://maps.app.goo.gl/papaya-bkc"], chain: "Pa Pa Ya" });
    expect(dup.isError).toBe(true);

    // An empty chain takes the place out again.
    expect((await call("set_chain", { placeId: ids[0], chain: "" })).value).toMatchObject({ chain: null });
    await ownerDiary.sync();
    items = await ownerDiary.listItems();
    expect((items.find((i) => i.id === ids[0])!.payload as { chain?: unknown }).chain).toBeUndefined();
    expect((await call("search_places", { query: "pa pa ya" })).value.total).toBe(2);
  });

  it("will not put a place someone else's device added into a chain", async () => {
    const theirs = await ownerDiary.write({
      type: "place",
      placeId: null,
      payload: { name: "Foo Lower Parel", category: "restaurant", location: { lat: 19.0, lng: 72.83 }, sourceLinks: [] },
    });
    await ownerDiary.sync();
    const refused = await call("set_chain", { placeId: theirs.id, chain: "Foo" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/Part of a chain/);
  });

  it("reads the owner's own group items, never a friend's, and will not rewrite them", async () => {
    const groupId = await createGroup(ownerDiary, api, "Bandra lot");
    owner = ownerDiary.device;
    const secretPlace = await ownerDiary.write({
      type: "private_place",
      placeId: null,
      payload: { name: "Group-only spot", category: "beach", location: { lat: 19.05, lng: 72.82 }, sourceLinks: [] },
      boards: [groupId],
    });
    await ownerDiary.write({ type: "status", placeId: secretPlace.id, payload: { status: "visited" }, boards: [groupId] });
    const note = await ownerDiary.write({ type: "comment", placeId: cafeId, payload: { text: "group only note" }, boards: [groupId] });
    const juhu = (await ownerDiary.listItems()).find((i) => i.type === "place" && (i.payload as { name: string }).name === "Juhu Beach")!;
    const juhuStatus = (await ownerDiary.listItems()).find((i) => i.type === "status" && i.placeId === juhu.id)!;
    await ownerDiary.write({ id: juhuStatus.id, type: "status", placeId: juhu.id, payload: { status: "visited" }, boards: [masterBoardOf(owner)!.id, groupId] });
    await ownerDiary.sync();
    expect(ownerDiary.skipped).toEqual([]);

    // A friend in the group writes there too.
    const friend = new Diary(await makeAccount(), new MemoryStorage(), api);
    const { secret: invite } = await createGroupInvite(api, ownerDiary.device, groupId, "Bandra lot");
    await acceptGroupInvite(friend, api, invite);
    await friend.sync();
    await friend.write({ type: "comment", placeId: cafeId, payload: { text: "friend's secret" }, boards: [groupId] });
    await friend.write({ type: "status", placeId: cafeId, payload: { status: "visited" }, boards: [groupId] });
    await friend.sync();
    expect(friend.skipped).toEqual([]);

    // Claude reads the owner's own group items, marked as on a group, through owner wraps.
    const wraps = await env.DB.prepare("SELECT envelope_id FROM envelope_owner_wraps").all<{ envelope_id: string }>();
    expect(wraps.results.map((r) => r.envelope_id)).toEqual(expect.arrayContaining([secretPlace.id, note.id, juhuStatus.id]));
    expect((await call("search_places", { query: "group" })).value.total).toBe(1);
    expect(await call("get_place", { placeId: secretPlace.id })).toMatchObject({ isError: false });
    const opinions = (await call("get_place", { placeId: cafeId })).value.opinions as { text?: string; mine: boolean; boards: string[] }[];
    expect(opinions.find((o) => o.text === "group only note")).toMatchObject({ mine: true, boards: ["group"] });
    expect(opinions.map((o) => o.text)).not.toContain("friend's secret");
    expect(opinions.every((o) => o.mine)).toBe(true);
    const visited = await call("search_places", { status: "visited" });
    expect((visited.value.places as { name: string }[]).map((p) => p.name)).toContain("Juhu Beach");

    // Nobody else's items get an owner wrap: the friend has no Claude device, and cannot wrap the owner's.
    const friendSigner = { deviceId: friend.device.deviceId, signSecretKey: friend.device.identity.signSecretKey };
    expect((await api.missingOwnerWraps(friendSigner)).envelopes).toEqual([]);
    const forged = { envelopeId: note.id, updatedAt: note.updatedAt, keyVersion: 1, nonce: "A".repeat(32), wrappedKey: "A".repeat(64) };
    expect((await api.putOwnerWraps([forged], friendSigner)).stored).toEqual([]);
    const friendRows = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM envelope_owner_wraps w JOIN envelopes e ON e.id = w.envelope_id WHERE e.author_id = ?",
    )
      .bind(friend.device.accountId)
      .first<{ n: number }>();
    expect(friendRows!.n).toBe(0);
    expect(claudeMayCall("GET", "/api/owner-wraps/missing")).toBe(false);
    expect(claudeMayCall("POST", "/api/owner-wraps")).toBe(false);

    // An edit gets a new content key; the next sync wraps it again, and Claude reads the new text.
    await ownerDiary.write({ id: note.id, type: "comment", placeId: cafeId, payload: { text: "group note, edited" } });
    await ownerDiary.sync();
    const edited = ((await call("get_place", { placeId: cafeId })).value.opinions as { text?: string }[]).map((o) => o.text);
    expect(edited).toContain("group note, edited");
    expect(edited).not.toContain("group only note");

    // Claude still cannot change a group item.
    const refused = await call("set_status", { placeId: juhu.id, status: "want" });
    expect(refused).toMatchObject({ isError: true });
    expect(refused.text).toMatch(/group/);
    expect((await call("add_comment", { placeId: secretPlace.id, text: "on Personal?" })).text).toMatch(/dropped pin/);

    // A status on the group board alone now counts for Claude, and it still will not add a second one.
    const prithvi = (await ownerDiary.listItems()).find((i) => i.type === "place" && (i.payload as { name: string }).name === "Prithvi Cafe")!;
    await ownerDiary.write({ type: "status", placeId: prithvi.id, payload: { status: "want" }, boards: [groupId] });
    await ownerDiary.sync();
    const want = await call("search_places", { status: "want" });
    expect((want.value.places as { id: string }[]).map((p) => p.id)).toContain(prithvi.id);
    expect((await call("set_status", { placeId: prithvi.id, status: "visited" })).isError).toBe(true);

    // The owner's group tags show in list_tags, but cannot go on Personal from here.
    const tagDef = await ownerDiary.write({ type: "tag_def", placeId: null, payload: { name: "Date night", emoji: "", description: "" }, boards: [groupId] });
    await ownerDiary.write({ type: "tag", placeId: juhu.id, payload: { tagId: tagDef.id }, boards: [groupId] });
    await ownerDiary.sync();
    const tags = (await call("list_tags")).value.tags as { id: string; boards: string[]; mine: boolean }[];
    expect(tags.find((t) => t.id === tagDef.id)).toMatchObject({ boards: ["group"], mine: true });
    const juhuTags = ((await call("get_place", { placeId: juhu.id })).value.opinions as { kind: string; tag?: string }[]).filter((o) => o.kind === "tag");
    expect(juhuTags.map((t) => t.tag)).toEqual(["Date night"]);
    expect((await call("add_tag", { placeId: cafeId, tagId: tagDef.id })).text).toMatch(/shared only with a group/);

    // A deleted group item is gone for Claude too, wrap and all.
    await ownerDiary.remove(note.id);
    await ownerDiary.sync();
    expect(((await call("get_place", { placeId: cafeId })).value.opinions as { id: string }[]).map((o) => o.id)).not.toContain(note.id);
    expect(await env.DB.prepare("SELECT 1 FROM envelope_owner_wraps WHERE envelope_id = ?").bind(note.id).first()).toBeNull();
  });

  describe("the one-time import of places outside Mumbai", () => {
    /** The assistant's routes with the import open until `until`. */
    const withImportUntil = (until: number): Fetch => {
      const app = new Hono<{ Bindings: Env }>().basePath("/api").route("/", assistantRoutes(unlockStored, until));
      return async (r) => app.fetch(r, env);
    };
    const open = withImportUntil(Number.MAX_SAFE_INTEGER);
    const closed = withImportUntil(Date.now() - 1);
    const amritsar = {
      name: "ITC Welcomhotel Amritsar",
      category: "restaurant",
      location: { lat: 31.6447, lng: 74.8189 },
      outsideMumbai: true,
      status: "visited",
    };
    const addPlaceSchema = async (fetch: Fetch) => {
      const body = (await (await rpc("tools/list", {}, { bearer: secret }, fetch)).json()) as {
        result: { tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[] };
      };
      return body.result.tools.find((t) => t.name === "add_place")!.inputSchema.properties;
    };

    it("adds a private place on Personal only, for the admin, while it is open", async () => {
      expect(await addPlaceSchema(open)).toHaveProperty("outsideMumbai");
      expect((await call("add_place", { ...amritsar, boards: ["public"] }, open)).text).toMatch(/only go to the "personal" board/);
      expect((await call("add_place", { ...amritsar, location: { lat: 19.02, lng: 72.85 } }, open)).text).toMatch(/inside Mumbai/);

      const added = await call("add_place", { ...amritsar, comment: "Breakfast buffet" }, open);
      expect(added.isError).toBe(false);
      expect(added.value).toMatchObject({ status: "visited", boards: ["personal"], outsideMumbai: true });
      const id = added.value.placeId as string;

      await ownerDiary.sync();
      expect(ownerDiary.skipped).toEqual([]);
      const items = await ownerDiary.listItems();
      expect(items.find((i) => i.id === id)).toMatchObject({ type: "private_place", boardIds: [owner.personalBoardId] });
      const opinions = items.filter((i) => i.placeId === id);
      expect(opinions.map((i) => i.type).sort()).toEqual(["comment", "status"]);
      for (const i of opinions) expect(i.boardIds).toEqual([owner.personalBoardId]);
      // Never in the catalogue.
      expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM place_link_hashes WHERE place_id = ?").bind(id).first("n")).toBe(0);

      const again = await call("add_place", { ...amritsar, name: "ITC Welcomhotel amritsar" }, open);
      expect(again.isError).toBe(true);
      expect(again.text).toContain(id);
    });

    it("is refused for an account that is not the admin", async () => {
      await env.DB.prepare("UPDATE accounts SET is_admin = 0 WHERE id = ?").bind(owner.accountId).run();
      try {
        expect((await call("add_place", { ...amritsar, name: "Kesar Da Dhaba" }, open)).text).toMatch(/closed/);
      } finally {
        await env.DB.prepare("UPDATE accounts SET is_admin = 1 WHERE id = ?").bind(owner.accountId).run();
      }
    });

    it("closes for good after its date", async () => {
      expect(await addPlaceSchema(closed)).not.toHaveProperty("outsideMumbai");
      expect((await call("add_place", { ...amritsar, name: "Kesar Da Dhaba" }, closed)).text).toMatch(/closed/);
    });
  });

  it("refuses writes until it has the newest key, with a plain message", async () => {
    // As if another device rotated the Personal key and no device of the owner has synced since.
    await env.DB.prepare("UPDATE boards SET key_version = key_version + 1 WHERE id = ?").bind(owner.personalBoardId).run();
    const refused = await call("set_status", { placeId: cafeId, status: "want" });
    expect(refused).toMatchObject({ isError: true });
    expect(refused.text).toMatch(/Open the app once/);
    // Reading older items still works.
    expect((await call("get_place", { placeId: cafeId })).isError).toBe(false);
  });

  it("stops working once the Claude device is revoked", async () => {
    await env.DB.prepare("UPDATE devices SET revoked_at = ? WHERE id = ?").bind(Date.now(), claudeDeviceId).run();
    expect((await rpc("tools/list")).status).toBe(401);
  });
});

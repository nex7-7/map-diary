"use client";

import { useCity } from "@/lib/map/city";
import Link from "next/link";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useItems } from "@/app/_entries/use-items";
import { AccountPage, accountStyles as s } from "@/app/_account/parts";
import { ProfileEditor } from "@/app/_account/profile-editor";
import { sealDate } from "@/app/diary/places-list";
import { Admin } from "@/app/admin/admin-page";
import { Devices } from "@/app/devices/devices-page";
import { proximity } from "@/lib/android/bridge";
import { listDevices, type Diary } from "@/lib/device";
import { useGroups } from "@/lib/groups";
import { profilesOf } from "@/lib/places/items-source";
import type { StatusOpinion } from "@/lib/places/types";
import { EMPTY_FILTERS, filterPlaces } from "@/lib/places/filter";
import { visitedOn } from "@/lib/places/visited";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Badge, Emoji, Icon, SealFace } from "@/lib/ui";
import { NearbyAlerts } from "./nearby-alerts";
import y from "./you.module.css";

/** `/profile`, the You tab: the inside cover of the diary, your stamps, and its contents. */
export function ProfilePage() {
  return (
    <AccountPage current="you" title="" back={false}>
      {(diary) => <You diary={diary} />}
    </AccountPage>
  );
}

const STAMP_TILTS = ["-8deg", "6deg", "-3deg", "9deg", "-11deg", "4deg"];

function You({ diary }: { diary: Diary }) {
  const city = useCity();
  const { loaded, items, snapshot, canChooseBoards } = useItems(diary);
  const me = diary.device.accountId;
  const profiles = useMemo(() => profilesOf(items), [items]);
  const mine = profiles.get(me);
  const taken = [...profiles].filter(([id]) => id !== me).map(([, p]) => p.name);
  const { groups } = useGroups(diary);
  // Claude counts as connected once its connector has called in; until then it is only set up.
  const [devices, setDevices] = useState<{ count: number; claude: "connected" | "waiting" | null } | null>(null);
  useEffect(() => {
    listDevices(diary).then(
      (o) => {
        const claude = o.devices.find((d) => d.kind === "claude");
        setDevices({ count: o.devices.length, claude: claude ? (claude.lastSeenAt === null ? "waiting" : "connected") : null });
      },
      () => undefined,
    );
  }, [diary]);

  const isAdmin = diary.device.isAdmin === true;
  const inApp = proximity() !== null;
  const name = snapshot.me.name === "Me" ? "" : snapshot.me.name;
  const myPlaces = useMemo(() => filterPlaces(snapshot.places, EMPTY_FILTERS, me).filter((l) => l.mine), [snapshot, me]);
  const visited = myPlaces
    .filter((l) => l.status === "visited")
    .map((l) => {
      const own = l.place.opinions.find((o): o is StatusOpinion => o.kind === "status" && o.authorId === me);
      return { l, at: own ? visitedOn(own) : l.addedAt };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
  const toGo = myPlaces.length - visited.length;
  const mineTags = snapshot.tags.filter((t) => t.authorId === me).length;
  const since = myPlaces.map((l) => l.addedAt).sort()[0];
  const master = canChooseBoards ? snapshot.boards.find((b) => b.kind === "master") : undefined;
  // Personal and groups: the master board holds the shared places, not opinions.
  const boardCount = snapshot.boards.filter((b) => b.kind !== "master").length;
  const avatar = mine?.avatar;
  // The first six stamps show by default; "All N" opens the whole collection here.
  const [allStamps, setAllStamps] = useState(false);
  const stamps = allStamps ? visited : visited.slice(0, 6);

  const contents: { href: string; title: string; value: string }[] = [
    { href: "/boards", title: "Boards", value: String(boardCount || (groups ? groups.length + 1 : "")) },
    // Making a group and pasting a group invite live on /groups, which must be reachable before
    // someone is in any group.
    { href: "/groups", title: "Groups", value: groups ? String(groups.length) : "" },
    { href: "/tags", title: "Tags", value: loaded ? String(mineTags) : "" },
  ];
  /** Which contents line is open: devices (and Claude, which is one of them), admin, or the profile. */
  const [open, setOpen] = useState<"devices" | "alerts" | "admin" | "profile" | null>(null);
  const toggle = (k: NonNullable<typeof open>) => (o: boolean) => setOpen(o ? k : null);

  return (
    <>
      <p className="kicker -mb-2 text-center">Inside the cover</p>
      <section className={y.cover}>
        <span className="tape left-1/2 -top-2.5 -ml-8 [transform:rotate(-3deg)]" aria-hidden />
        <div className="flex items-start gap-3.5">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="kicker">This diary belongs to</span>
            <span className="relative max-w-full self-start">
              <span className="hand pop inline-block max-w-full text-[44px] leading-[1.15] [overflow-wrap:anywhere] [--r:-2deg]" style={{ animationDelay: "0.1s" }}>
                {name || "You"}
              </span>
              <svg viewBox="0 0 140 12" className="absolute -bottom-1 left-0 h-2.5 w-full" preserveAspectRatio="none" aria-hidden>
                <path d="M2 8c30-5 70-6 136-2" className="draw-path" fill="none" stroke="var(--seal)" strokeWidth="2.4" strokeLinecap="round" style={{ animationDelay: "0.45s" }} />
              </svg>
            </span>
            <span className="mt-1.5 text-[13px] text-ink-2">
              {city.name}{since ? ` · keeping it since ${new Date(since).toLocaleDateString("en-IN", { month: "short", year: "numeric" })}` : ""}
            </span>
            {isAdmin && (
              <span className="mt-1.5">
                <Badge tone="ok">
                  <Icon name="shield" size="s" />
                  Admin
                </Badge>
              </span>
            )}
          </div>
          <div className={`pop ${y.polaroid} [--r:5deg]`} style={{ animationDelay: "0.25s" }}>
            <span className="tape left-6 -top-2 h-4 w-11 [transform:rotate(4deg)]" aria-hidden />
            {avatar?.kind === "photo" ? (
              <img src={avatar.dataUrl} alt="" className="size-[78px] object-cover" />
            ) : (
              <span className="grit grid size-[78px] place-items-center bg-seal font-serif text-[44px] text-cream" aria-hidden>
                {avatar?.kind === "emoji" ? <Emoji emoji={avatar.emoji} /> : ([...(name || "Y")][0]?.toUpperCase() ?? "Y")}
              </span>
            )}
          </div>
        </div>
      </section>

      <div className={`rise ${y.stats}`} style={{ animationDelay: "0.3s" }}>
        <Stat n={visited.length} label="stamped" ink="var(--seal)" />
        <Stat n={toGo} label="to go" ink="var(--graphite)" />
        <Stat n={boardCount} label="boards" ink="var(--plum)" />
        <Stat n={mineTags} label="tags" ink="var(--indigo)" />
      </div>

      <section className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <h2 className="display text-[28px]">
            Stamp <i>collection</i>
          </h2>
          {visited.length > 6 && (
            <button type="button" onClick={() => setAllStamps((v) => !v)} aria-expanded={allStamps} className="sketch-link text-[13px] font-semibold">
              {allStamps ? "Show fewer" : `All ${visited.length}`}
            </button>
          )}
        </div>
        {visited.length === 0 ? (
          <p className={y.empty}>No stamps yet. Mark a place Visited and its seal lands here.</p>
        ) : (
          <div className={y.stamps}>
            {stamps.map(({ l, at }, i) => (
              <Link key={l.place.id} href={`/place#${encodeURIComponent(l.place.id)}`} className="flex flex-col items-center gap-1.5 text-center text-ink no-underline">
                <span className="seal slam size-[72px]" style={{ "--r": STAMP_TILTS[i % STAMP_TILTS.length], animationDelay: `${i < 6 ? 400 + i * 90 : 0}ms` } as CSSProperties} role="img" aria-label={`Visited ${sealDate(at)}`}>
                  <SealFace date={sealDate(at)} size={72} />
                </span>
                <span className="text-[11.5px] leading-tight font-semibold">{l.place.name}</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col">
        <h2 className="display mb-1 text-[28px]">Contents</h2>
        {contents.map((c) => (
          <Link key={c.title} href={c.href} className={y.toc}>
            <span>{c.title}</span>
            <span className={y.lead} aria-hidden />
            <span className={y.val}>{c.value}</span>
          </Link>
        ))}
        <Collapsible open={open === "devices"} onOpenChange={toggle("devices")}>
          <CollapsibleTrigger className={y.toc}>
            <span>Devices and Claude</span>
            <span className={y.lead} aria-hidden />
            <span className={y.val} style={devices?.claude === "connected" ? { color: "var(--clay)" } : undefined}>
              {devices ? `${devices.count}${devices.claude === "connected" ? ", Claude connected" : devices.claude === "waiting" ? ", Claude set up, waiting for first use" : ""}` : ""}
            </span>
            <span className={y.chev}>
              <Icon name="chevronRight" size="m" />
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent className="rise grid gap-6 pb-4">
            <p className="hand m-0 text-[15.5px] text-ink-2">Each device holds its own key. Remove one you&apos;ve lost and your other devices move to new keys.</p>
            <Devices diary={diary} />
          </CollapsibleContent>
        </Collapsible>
        {inApp && (
          <Collapsible open={open === "alerts"} onOpenChange={toggle("alerts")}>
            <CollapsibleTrigger className={y.toc}>
              <span>Nearby alerts</span>
              <span className={y.lead} aria-hidden />
              <span className={y.val} />
              <span className={y.chev}>
                <Icon name="chevronRight" size="m" />
              </span>
            </CollapsibleTrigger>
            <CollapsibleContent className="rise grid gap-6 pb-4">
              <p className="hand m-0 text-[15.5px] text-ink-2">This phone nudges you when you linger near a place you want to go to. Where you are never leaves the phone.</p>
              <NearbyAlerts />
            </CollapsibleContent>
          </Collapsible>
        )}
        {isAdmin && (
          <Collapsible open={open === "admin"} onOpenChange={toggle("admin")}>
            <CollapsibleTrigger className={y.toc}>
              <span>Admin</span>
              <span className={y.lead} aria-hidden />
              <span className={y.val}>only you</span>
              <span className={y.chev}>
                <Icon name="chevronRight" size="m" />
              </span>
            </CollapsibleTrigger>
            <CollapsibleContent className="rise grid gap-6 pb-4">
              <p className="hand m-0 text-[15.5px] text-ink-2">You can change shared facts and membership. You still can&apos;t read other people&apos;s boards.</p>
              <Admin diary={diary} />
            </CollapsibleContent>
          </Collapsible>
        )}
        {loaded && (
          <Collapsible open={open === "profile"} onOpenChange={toggle("profile")}>
            <CollapsibleTrigger className={y.toc}>
              <span>Name and picture</span>
              <span className={y.lead} aria-hidden />
              <span className={y.val}>{name ? "set" : "not yet"}</span>
              <span className={y.chev}>
                <Icon name="chevronRight" size="m" />
              </span>
            </CollapsibleTrigger>
            <CollapsibleContent className="rise pb-3">
              {master ? (
                <div className={s.card}>
                  <ProfileEditor diary={diary} masterId={master.id} current={mine} takenNames={taken} />
                </div>
              ) : (
                <p className="hand m-0 text-[15.5px] text-ink-2">You can set a name and picture once the diary has finished setting up. Until then friends see you as “Friend”.</p>
              )}
            </CollapsibleContent>
          </Collapsible>
        )}
      </section>
    </>
  );
}

function Stat({ n, label, ink }: { n: number; label: string; ink: string }) {
  return (
    <div className={y.stat}>
      <span className="worn text-[28px] leading-none" style={{ color: ink }}>
        {n}
      </span>
      <span className="kicker text-[9.5px]">{label}</span>
    </div>
  );
}

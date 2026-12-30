"use client";

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { ListedPlace } from "@/lib/places/filter";
import type { Status } from "@/lib/places/types";
import { Icon } from "@/lib/ui";
import type { IconName } from "@/lib/ui/icon-paths";

/** Where a right-click (or a long press) on a place landed, in viewport pixels. */
export interface PlaceMenuAt {
  id: string;
  x: number;
  y: number;
}

/** The place page's address; the id stays in the fragment, so the server never sees it. */
export function placeHref(id: string): string {
  return `/place#${encodeURIComponent(id)}`;
}

/** Opens the place page in a new browser tab, leaving this one (filters, scroll, map) as it is. */
export function openPlaceInNewTab(id: string): void {
  window.open(placeHref(id), "_blank", "noopener");
}

interface Props {
  at: PlaceMenuAt | null;
  item: ListedPlace | undefined;
  onClose: () => void;
  onOpen: (id: string) => void;
  /** Selects the place, which shows its card over the map; left out where there is no map in view. */
  onShowOnMap?: ((id: string) => void) | undefined;
  onSetStatus: (id: string, status: Status) => void;
}

/**
 * The right-click menu on a map pin or a list row: open the place page (here or in a new tab),
 * show it on the map, stamp it, open it in Google Maps or copy its name. It opens where the
 * click was, in the same paper menu as the ⋯ menus.
 */
export function PlaceMenu({ at, item, onClose, onOpen, onShowOnMap, onSetStatus }: Props) {
  if (!at || !item) return null;
  const { place } = item;
  const myStatus = item.myStatus?.status;
  const entries: ({ label: string; icon: IconName; onSelect: () => void } | "rule")[] = [
    { label: "Open place page", icon: "chevronRight", onSelect: () => onOpen(place.id) },
    { label: "Open in new tab", icon: "external", onSelect: () => openPlaceInNewTab(place.id) },
    ...(onShowOnMap ? [{ label: "Show on map", icon: "map" as const, onSelect: () => onShowOnMap(place.id) }] : []),
    "rule",
    // Only ways onto the list or up to Visited: un-stamping stays on the card and place page, away from a stray click.
    ...(myStatus !== "visited" ? [{ label: "Stamp visited", icon: "check" as const, onSelect: () => onSetStatus(place.id, "visited") }] : []),
    ...(myStatus === undefined ? [{ label: "Add to Want to", icon: "clock" as const, onSelect: () => onSetStatus(place.id, "want") }] : []),
    { label: "Open in Google Maps", icon: "globe", onSelect: () => window.open(googleMapsLink(item), "_blank", "noopener") },
    { label: "Copy name", icon: "copy", onSelect: () => void navigator.clipboard?.writeText(place.name).catch(() => undefined) },
  ];
  return (
    // Keyed by the spot, so a second right-click elsewhere opens a fresh menu there.
    // Not modal: a modal menu blocks the page, so the next right-click would get the browser's own menu.
    <DropdownMenu key={`${at.id}@${at.x},${at.y}`} open modal={false} onOpenChange={(o) => !o && onClose()}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-0" style={{ left: at.x, top: at.y }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        sideOffset={2}
        collisionPadding={8}
        aria-label={place.name}
        className="min-w-[13rem]"
        // Focus would go back to the hidden anchor; leave it where the click was.
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <p className="truncate px-2.5 pt-1 pb-1.5 font-serif text-[15px] text-ink-2">{place.name}</p>
        {entries.map((e, i) =>
          e === "rule" ? (
            <DropdownMenuSeparator key={`rule-${i}`} />
          ) : (
            <DropdownMenuItem key={e.label} onSelect={e.onSelect}>
              <Icon name={e.icon} size="m" />
              {e.label}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function googleMapsLink({ place }: ListedPlace): string {
  return `https://www.google.com/maps/search/?api=1&query=${place.location.lat},${place.location.lng}`;
}

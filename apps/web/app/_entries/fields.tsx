"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { oneEmoji } from "@/lib/entries/emoji";
import { customCategory } from "@/lib/entries/facts";
import { pickBoard } from "@/lib/places/boards";
import { CATEGORY_STYLES, categoryStyle, STATUS_LABELS } from "@/lib/places/categories";
import type { TagDefPayload } from "@/lib/places/payloads";
import { BUILTIN_CATEGORIES, type Category, type Status } from "@/lib/places/types";
import { BoardBadge, Icon } from "@/lib/ui";
import styles from "./entries.module.css";

/** Want to and Visited as two rubber stamps; the one that is on is inked in. */
export function StatusToggle({ value, onChange, disabled, label = "Status" }: { value: Status | null; onChange: (s: Status) => void; disabled?: boolean; label?: string }) {
  return (
    <div className={styles.stamps} role="group" aria-label={label}>
      {(["want", "visited"] as const).map((s) => (
        <button key={s} type="button" className={styles.stampbtn} aria-pressed={value === s} disabled={disabled} onClick={() => value !== s && onChange(s)}>
          <span className={s === "want" ? styles.stampwant : `grit ${styles.stampvisited}`} aria-hidden />
          {STATUS_LABELS[s]}
        </button>
      ))}
    </div>
  );
}

export function CategoryPicker({ value, onChange }: { value: Category; onChange: (c: Category) => void }) {
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const isCustom = value.startsWith("custom:");

  const addCustom = () => {
    const c = customCategory(label);
    if (c) onChange(c);
    setAdding(false);
    setLabel("");
  };

  return (
    <div className={styles.chips} role="group" aria-label="Category">
      {BUILTIN_CATEGORIES.map((c) => (
        <button key={c} type="button" className={styles.chip} aria-pressed={value === c} onClick={() => onChange(c)}>
          <Icon name={CATEGORY_STYLES[c].glyph} size="s" />
          {CATEGORY_STYLES[c].label}
        </button>
      ))}
      {isCustom && (
        <button type="button" className={styles.chip} aria-pressed onClick={() => setAdding(true)}>
          <Icon name={categoryStyle(value).glyph} size="s" />
          {categoryStyle(value).label}
        </button>
      )}
      {adding ? (
        <span className={styles.row}>
          <input
            className={styles.input}
            style={{ width: "11rem", padding: "6px 10px" }}
            autoFocus
            placeholder="New category"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addCustom();
              }
              if (e.key === "Escape") setAdding(false);
            }}
          />
          <button type="button" className={styles.textbutton} onClick={addCustom}>
            Add
          </button>
        </span>
      ) : (
        !isCustom && (
          <button type="button" className={styles.chip} onClick={() => setAdding(true)}>
            <Icon name="plus" size="s" />
            Other
          </button>
        )
      )}
    </div>
  );
}

export interface TagChoice extends TagDefPayload {
  id: string;
}

interface TagPickerProps {
  tags: readonly TagChoice[];
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onCreate: (def: TagDefPayload) => void;
  disabled?: boolean;
  /** Shown inside a picked chip: where that tag of the person's is posted. */
  stamps?: ReadonlyMap<string, ReactNode>;
}

/** Tag chips (the description shows on hover and long-press) and a form for a new tag. */
export function TagPicker({ tags, selected, onToggle, onCreate, disabled, stamps }: TagPickerProps) {
  const [creating, setCreating] = useState(false);
  const [def, setDef] = useState<TagDefPayload>({ name: "", emoji: "", description: "" });

  const create = () => {
    if (!def.name.trim()) return;
    onCreate(def);
    setDef({ name: "", emoji: "", description: "" });
    setCreating(false);
  };

  return (
    <div className={styles.section}>
      <div className={styles.chips} role="group" aria-label="Tags">
        {tags.map((t) => (
          <button
            key={t.id}
            type="button"
            className={styles.chip}
            aria-pressed={selected.has(t.id)}
            title={t.description || undefined}
            onClick={() => onToggle(t.id)}
            disabled={disabled}
          >
            {t.emoji ? `${t.emoji} ` : ""}
            {t.name}
            {selected.has(t.id) && stamps?.get(t.id)}
          </button>
        ))}
        {!creating && (
          <button type="button" className={styles.chip} onClick={() => setCreating(true)} disabled={disabled}>
            <Icon name="plus" size="s" />
            New tag
          </button>
        )}
      </div>
      {creating && (
        <div className={styles.newtag}>
          <input
            className={styles.input}
            aria-label="Emoji (optional)"
            style={{ textAlign: "center" }}
            placeholder="Emoji"
            value={def.emoji}
            onChange={(e) => setDef({ ...def, emoji: oneEmoji(e.target.value) })}
          />
          <input
            className={styles.input}
            aria-label="Tag name"
            placeholder="Name"
            autoFocus
            value={def.name}
            onChange={(e) => setDef({ ...def, name: e.target.value })}
          />
          <input
            className={`${styles.input} ${styles.full}`}
            aria-label="What the tag means"
            placeholder="What it means (optional)"
            value={def.description}
            onChange={(e) => setDef({ ...def, description: e.target.value })}
          />
          <div className={`${styles.row} ${styles.full}`}>
            <button type="button" className={styles.secondary} onClick={() => setCreating(false)}>
              Cancel
            </button>
            <button type="button" className={styles.primary} onClick={create} disabled={!def.name.trim()}>
              Add tag
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export interface BoardChoice {
  id: string;
  name: string;
  kind: "master" | "group" | "personal";
}

const BOARD_ICONS = { personal: "lock", master: "globe", group: "users" } as const;
/** The ink each board's stamp is pressed in. */
const BOARD_INK: Record<BoardChoice["kind"], CSSProperties> = {
  personal: { "--stamp": "var(--ink)", "--stamp-wash": "var(--page)" } as CSSProperties,
  master: { "--stamp": "var(--indigo)", "--stamp-wash": "var(--indigo-wash)" } as CSSProperties,
  group: { "--stamp": "var(--plum)", "--stamp-wash": "var(--plum-wash)" } as CSSProperties,
};
const BOARD_SHORT: Record<BoardChoice["kind"], string> = { personal: "Only you", master: "Everyone", group: "This group" };

const BOARD_HINTS: Record<BoardChoice["kind"], string> = {
  personal: "Only you can read it.",
  master: "Everyone on the app can read it.",
  group: "Only that group can read it.",
};

/**
 * Where an opinion goes: Personal and any of the person's groups, in any mix; Personal unless
 * the person picks otherwise. There is no Public board.
 */
export function BoardPicker({
  boards,
  value,
  onChange,
  label = "Who can read it",
}: {
  boards: readonly BoardChoice[];
  value: readonly string[];
  onChange: (ids: string[]) => void;
  label?: string;
}) {
  const picked = boards.filter((b) => value.includes(b.id));
  return (
    <div className={styles.section}>
      <div className={styles.chips} role="group" aria-label={label}>
        {boards.map((b) => {
          const on = value.includes(b.id);
          return (
            <button
              key={b.id}
              type="button"
              className={styles.bopt}
              aria-pressed={on}
              style={BOARD_INK[b.kind]}
              onClick={() => {
                const next = pickBoard(boards, value, b.id);
                if (next.join() !== value.join()) onChange(next);
              }}
            >
              <Icon name={BOARD_ICONS[b.kind]} size="m" />
              <span>
                {b.name}
                <small>{BOARD_SHORT[b.kind]}</small>
              </span>
              {on && <Icon name="check" size="m" />}
            </button>
          );
        })}
      </div>
      <p className={styles.note}>
        {readersHint(picked)}
      </p>
    </div>
  );
}

/**
 * Where tags or a note go: with the status unless the person picks their own boards. `value`
 * is null while it follows the status.
 */
export function FollowBoards({
  what,
  boards,
  statusBoards,
  value,
  onChange,
  compact = false,
}: {
  what: string;
  boards: readonly BoardChoice[];
  statusBoards: readonly string[];
  value: readonly string[] | null;
  onChange: (ids: string[] | null) => void;
  /** One short line ("on Personal · Change"), where the page already says tags and notes follow the status. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const shown = value ?? statusBoards;
  const picked = boards.filter((b) => shown.includes(b.id));
  const names = picked.map((b) => b.name);
  return (
    <div className={styles.section}>
      <div className={styles.row}>
        {compact ? (
          <span className={styles.onboards}>
            {what === "Comment" ? "on" : `${what} on`}
            {picked.length > 0 ? picked.map((b) => <BoardBadge key={b.id} kind={b.kind} name={b.name} />) : " Personal"}
          </span>
        ) : (
          <span className={styles.note}>
            {what} shown on {names.join(", ") || "Personal"}
            {value === null ? ", like the status" : ""}
          </span>
        )}
        <button type="button" className={styles.textbutton} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Done" : "Change"}
        </button>
        {open && value !== null && (
          <button type="button" className={styles.textbutton} onClick={() => onChange(null)}>
            Same as the status
          </button>
        )}
      </div>
      {open && <BoardPicker boards={boards} value={shown} onChange={onChange} label={`Who can read the ${what.toLowerCase()}`} />}
    </div>
  );
}

/**
 * The boards an opinion can go to: Personal first, then groups. The master board holds the
 * shared catalogue and profiles only, so it is never offered.
 */
export function boardChoices(boards: readonly { id: string; kind: BoardChoice["kind"]; name: string }[]): BoardChoice[] {
  const order = { personal: 0, group: 1, master: 2 } as const;
  return boards.filter((b) => b.kind !== "master").sort((a, b) => order[a.kind] - order[b.kind]);
}

/** Who can read something posted to these boards, in one sentence. */
export function readersHint(picked: readonly Pick<BoardChoice, "kind" | "name">[]): string {
  const groups = picked.filter((b) => b.kind === "group").map((b) => b.name);
  const personal = picked.some((b) => b.kind === "personal");
  if (groups.length === 0) return BOARD_HINTS.personal;
  const who = groups.length === 1 ? groups[0]! : `${groups.slice(0, -1).join(", ")} and ${groups.at(-1)!}`;
  return personal ? `It's on your Personal board, and ${who} can read it.` : `Only ${who} can read it.`;
}

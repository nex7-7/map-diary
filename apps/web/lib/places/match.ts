import { normaliseChainName } from "@map-diary/crypto";

/**
 * Loose name matching for "is this place already in the diary?": a name typed in part
 * ("east 7th"), with a small typo ("East 7th Piza"), or read off a link with the area stuck on
 * ("East 7th Pizza Deli Bandra West" from a Zomato or District link) still finds "East 7th
 * Pizza & Deli". Runs on the device over what it already holds; nothing is sent.
 */

/** Words that say nothing about which place it is, so they never make a match on their own. */
const GENERIC = new Set([
  "and",
  "the",
  "of",
  "by",
  "n",
  "at",
  "in",
  "restaurant",
  "restaurants",
  "cafe",
  "bar",
  "kitchen",
  "eatery",
  "co",
  "company",
  "pvt",
  "ltd",
  "mumbai",
  "bombay",
]);

export function nameTokens(name: string): string[] {
  return normaliseChainName(name).split(" ").filter(Boolean);
}

/** Edit distance, stopping once it is past `max`. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
      row.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev = row;
  }
  return prev[b.length]!;
}

/** A word in the query stands for a word in the name: the same, a start of it, or a small typo. */
function wordMatches(q: string, p: string): boolean {
  if (q === p) return true;
  if (q.length >= 3 && p.startsWith(q)) return true;
  const longest = Math.max(q.length, p.length);
  if (Math.min(q.length, p.length) < 4) return false;
  return editDistance(q, p, longest >= 8 ? 2 : 1) <= (longest >= 8 ? 2 : 1);
}

function distinct(words: readonly string[]): string[] {
  const kept = words.filter((w) => !GENERIC.has(w));
  return kept.length > 0 ? kept : [...words];
}

/**
 * How well a query matches a place name, lower better, or null for no match:
 * 0 the same name; 1 the query is all inside the name, or the name all inside the query;
 * up to 2 the looser of those. `extra` words (the place's address) may stand for query words
 * the name doesn't have, so "East 7th Bandra" finds the Bandra one.
 */
export function nameMatch(query: string, placeName: string, extra: readonly string[] = []): number | null {
  const q = nameTokens(query);
  const p = nameTokens(placeName);
  if (q.length === 0 || p.length === 0) return null;
  if (q.join(" ") === p.join(" ")) return 0;
  const compactQ = q.join("");
  const compactP = p.join("");
  if (compactQ.length < 3) return null;
  if (compactQ === compactP) return 0;

  const qWords = distinct(q);
  const pWords = distinct(p);
  const inName = qWords.filter((w) => p.some((x) => wordMatches(w, x)));
  const inExtra = qWords.filter((w) => !inName.includes(w) && extra.some((x) => wordMatches(w, x)));
  const nameCovered = pWords.filter((w) => q.some((x) => x === w || wordMatches(x, w) || wordMatches(w, x)));
  const qCov = inName.length / qWords.length;
  const pCov = nameCovered.length / pWords.length;
  const score = 2 - (qCov + pCov) / 2;

  // What was typed is all in the name (the address may cover a word or two).
  if (inName.length > 0 && inName.length + inExtra.length === qWords.length && inName.join("").length >= 3 && qCov >= 0.5) return score;
  // The whole name is in a longer text, as a link's name with the area after it.
  if (nameCovered.length === pWords.length && nameCovered.join("").length >= 3 && qCov >= 0.3) return score;
  // Typed together what the name writes apart: "east7th" for "East 7th".
  if (compactQ.length >= 4 && compactP.includes(compactQ)) return score;
  return null;
}

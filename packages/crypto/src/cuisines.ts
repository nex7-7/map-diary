/**
 * The fixed cuisine labels the filters offer (Snehil, 2026-12-20). A place keeps its cuisine as
 * free text (shown on its card and searched); the labels are worked out from that text on the
 * device, so no saved facts are rewritten. A place can carry several labels. Cuisine text that
 * matches none of them is labelled "Other", so the place still shows up under the filter.
 */
export const CUISINE_LABELS = [
  "North Indian & Mughlai",
  "South Indian",
  "Regional Indian",
  "Seafood & coastal",
  "Street food",
  "Chinese",
  "Pan-Asian",
  "Japanese & sushi",
  "Italian & pizza",
  "American",
  "Burgers & sandwiches",
  "Mexican",
  "Mediterranean & Middle Eastern",
  "Continental & European",
  "Bar food",
  "Café & bakery",
  "Desserts",
  "Pure veg",
] as const;

export type CuisineLabel = (typeof CUISINE_LABELS)[number];
export const OTHER_CUISINE = "Other";
export type CuisineFilterLabel = CuisineLabel | typeof OTHER_CUISINE;

/** The label names in one line, for tool descriptions and resolver instructions. */
export const CUISINE_LABELS_TEXT = CUISINE_LABELS.join(", ");

export function isCuisineFilterLabel(value: string): value is CuisineFilterLabel {
  return value === OTHER_CUISINE || (CUISINE_LABELS as readonly string[]).includes(value);
}

/** Word stems per label, matched at word starts in lower-case, accent-free text. */
const RULES: ReadonlyArray<readonly [CuisineLabel, RegExp]> = [
  ["North Indian & Mughlai", /\b(north indian|punjabi|mughlai|kebab|kabab|tandoor|tikka|delhi|chaap|awadhi|lucknowi|biryani|frontier|dhaba)/],
  ["South Indian", /\b(south indian|dosa|idli|tiffin|udupi|chettinad|kerala|andhra|tamil|karnataka)/],
  [
    "Regional Indian",
    /\b(maharashtrian|marathi|bengali|parsi|gujarati|rajasthani|kathiawadi|sindhi|bohri|kashmiri|bihari|assamese|naga|north[- ]eastern|odia|hyderabadi|thali|modern indian|regional)/,
  ],
  ["Seafood & coastal", /\b(seafood|sea food|fish|mangalorean|malvani|konkani|goan|coastal|koli)/],
  ["Street food", /\b(street food|chaat|kolkata roll|calcutta roll|rolls?\b|vada pav|pav bhaji|frankie|bhel|pani ?puri)/],
  ["Chinese", /\b(chinese|sichuan|szechuan|indo[- ]chinese|cantonese|noodle|dim ?sum|hakka)/],
  ["Pan-Asian", /\b(asian|pan[- ]asian|oriental|thai|korean|tibetan|momo|vietnamese|burmese|indonesian|malaysian|singaporean|nepali|bao)/],
  ["Japanese & sushi", /\b(japanese|sushi|ramen|izakaya|teppanyaki)/],
  ["Italian & pizza", /\b(italian|pasta|pizza|pizzeria|neapolitan|trattoria)/],
  ["American", /\b(american|(?<!all[- ]day )diner|bbq|barbe?cue|smokehouse|smoked|tex[- ]mex|grill|steak|fried chicken|wings)/],
  ["Burgers & sandwiches", /\b(burger|sandwich|sub\b|subs\b|fast food|hot ?dog|deli\b)/],
  ["Mexican", /\b(mexican|burrito|taco|nacho|quesadilla)/],
  [
    "Mediterranean & Middle Eastern",
    /\b(mediterranean|middle eastern|lebanese|arabic|arabian|shawarma|falafel|greek|turkish|persian|afghan|mezze|hummus)/,
  ],
  ["Continental & European", /\b(continental|european|german|portuguese|peri[- ]peri|spanish|french|british|english|russian|sizzler|tapas)/],
  ["Bar food", /\b(bar food|pub|gastropub|taproom|brewery|brew ?pub|beer|cocktail)/],
  ["Café & bakery", /\b(cafe|coffee|bakery|bakehouse|patisserie|all[- ]day|healthy|salad|irani|tea\b|chai|juice|smoothie|breakfast|brunch)/],
  ["Desserts", /\b(dessert|ice ?cream|gelato|frozen yog|froyo|kulfi|mithai|sweets?\b|waffle|chocolate|cake|falooda)/],
  ["Pure veg", /\b(vegetarian|pure veg|veg only|vegan|jain|satvik|sattvic)/],
];

/** Plain "Indian" with no region counts as North Indian, the usual meaning on menus. */
const PLAIN_INDIAN = /\bindian\b/;

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/**
 * The labels a place's cuisine text maps to, in the order of `CUISINE_LABELS`, or ["Other"]
 * when none match. No text (a beach, a cinema) gives no labels at all.
 */
export function cuisineLabels(cuisine: string | undefined): CuisineFilterLabel[] {
  if (cuisine === undefined || cuisine.trim() === "") return [];
  const found = new Set<CuisineLabel>();
  for (const part of fold(cuisine).split(/[,;/|+]/)) {
    const token = part.trim();
    if (token === "") continue;
    let indianRegion = false;
    for (const [label, re] of RULES) {
      if (!re.test(token)) continue;
      found.add(label);
      if (label === "North Indian & Mughlai" || label === "South Indian" || label === "Regional Indian") indianRegion = true;
    }
    if (!indianRegion && PLAIN_INDIAN.test(token)) found.add("North Indian & Mughlai");
  }
  if (found.size === 0) return [OTHER_CUISINE];
  return CUISINE_LABELS.filter((l) => found.has(l));
}

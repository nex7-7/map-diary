import { describe, expect, it } from "vitest";
import { CUISINE_LABELS, cuisineLabels, isCuisineFilterLabel } from "../src/cuisines";

describe("cuisineLabels", () => {
  it("maps the catalogue's cuisine texts", () => {
    const cases: Array<[string, string[]]> = [
      ["North Indian (Punjabi)", ["North Indian & Mughlai"]],
      ["Portuguese, Peri-Peri Chicken", ["Continental & European"]],
      ["German, Bar Food", ["Continental & European", "Bar food"]],
      ["Continental, BBQ, Pizza", ["Italian & pizza", "American", "Continental & European"]],
      ["Bakery, Coffee", ["Café & bakery"]],
      ["Bakery, Desserts", ["Café & bakery", "Desserts"]],
      ["American diner", ["American"]],
      ["All-day diner", ["Café & bakery"]],
      ["Kebabs, shawarma, Mughlai", ["North Indian & Mughlai", "Mediterranean & Middle Eastern"]],
      ["Asian, Italian, North Indian (vegetarian)", ["North Indian & Mughlai", "Pan-Asian", "Italian & pizza", "Pure veg"]],
      ["North Indian, Street Food", ["North Indian & Mughlai", "Street food"]],
      ["Smokehouse", ["American"]],
      ["Ice Cream", ["Desserts"]],
      ["American, Sandwiches, Burgers", ["American", "Burgers & sandwiches"]],
      ["Asian, Chinese, Sushi", ["Chinese", "Pan-Asian", "Japanese & sushi"]],
      ["Multi-cuisine", ["Other"]],
      ["Kolkata rolls", ["Street food"]],
      ["Momos, Tibetan", ["Pan-Asian"]],
      ["Indian", ["North Indian & Mughlai"]],
      ["Modern Indian, Bar Food", ["Regional Indian", "Bar food"]],
      ["Royal Indian thali", ["Regional Indian"]],
      ["North Indian, South Indian, Chinese (vegetarian)", ["North Indian & Mughlai", "South Indian", "Chinese", "Pure veg"]],
      ["Seafood, Mangalorean", ["Seafood & coastal"]],
      ["Maharashtrian, Seafood", ["Regional Indian", "Seafood & coastal"]],
      ["Sizzlers, Continental", ["Continental & European"]],
      ["Sichuan, noodles", ["Chinese"]],
      ["Lebanese, Middle Eastern", ["Mediterranean & Middle Eastern"]],
      ["Burger, Fast Food", ["Burgers & sandwiches"]],
      ["Mithai, Desserts", ["Desserts"]],
      ["Frozen Yogurt, Desserts", ["Desserts"]],
      ["Cafe, European, Healthy Food", ["Continental & European", "Café & bakery"]],
      ["Café", ["Café & bakery"]],
      ["Thai", ["Pan-Asian"]],
      ["Japanese, Korean", ["Pan-Asian", "Japanese & sushi"]],
      ["Mexican", ["Mexican"]],
      ["American, Tex-Mex", ["American"]],
      ["South Indian (vegetarian)", ["South Indian", "Pure veg"]],
      ["Bengali", ["Regional Indian"]],
      ["Irani", ["Café & bakery"]],
      ["Parsi", ["Regional Indian"]],
      ["Pizza", ["Italian & pizza"]],
    ];
    for (const [text, labels] of cases) expect([text, cuisineLabels(text)]).toEqual([text, labels]);
  });

  it("does not mistake Delhi for a deli", () => {
    expect(cuisineLabels("Delhi street food")).toEqual(["North Indian & Mughlai", "Street food"]);
  });

  it("gives no labels without cuisine text", () => {
    expect(cuisineLabels(undefined)).toEqual([]);
    expect(cuisineLabels("  ")).toEqual([]);
  });

  it("knows its labels", () => {
    expect(CUISINE_LABELS).toHaveLength(18);
    expect(isCuisineFilterLabel("Other")).toBe(true);
    expect(isCuisineFilterLabel("Sandwiches, Coffee")).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { pickBoard } from "../lib/places/boards";

const boards = [
  { id: "p", name: "Personal", kind: "personal" },
  { id: "m", name: "Public", kind: "master" },
  { id: "a", name: "Duo", kind: "group" },
  { id: "b", name: "Four", kind: "group" },
] as const;

describe("pickBoard", () => {
  it("lets Personal and groups be picked in any mix", () => {
    expect(pickBoard(boards, ["p"], "a")).toEqual(["p", "a"]);
    expect(pickBoard(boards, ["p", "a"], "b")).toEqual(["p", "a", "b"]);
    expect(pickBoard(boards, ["a", "b"], "p")).toEqual(["a", "b", "p"]);
    expect(pickBoard(boards, ["p", "a"], "p")).toEqual(["a"]);
  });

  it("always keeps one board picked", () => {
    expect(pickBoard(boards, ["b"], "b")).toEqual(["b"]);
    expect(pickBoard(boards, ["p"], "p")).toEqual(["p"]);
  });

  it("never picks the old Public board, and drops it from what was picked", () => {
    expect(pickBoard(boards, ["p"], "m")).toEqual(["p"]);
    expect(pickBoard(boards, ["m"], "a")).toEqual(["a"]);
  });
});

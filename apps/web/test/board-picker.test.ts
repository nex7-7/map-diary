import { describe, expect, it } from "vitest";
import { pickBoard } from "../lib/places/boards";

const boards = [
  { id: "p", name: "Personal", kind: "personal" },
  { id: "m", name: "Public", kind: "master" },
  { id: "a", name: "Duo", kind: "group" },
  { id: "b", name: "Four", kind: "group" },
] as const;

describe("pickBoard", () => {
  it("keeps Personal on its own, since only its owner reads it", () => {
    expect(pickBoard(boards, ["a", "b"], "p")).toEqual(["p"]);
    expect(pickBoard(boards, ["p"], "a")).toEqual(["a"]);
    expect(pickBoard(boards, ["p"], "p")).toEqual(["p"]);
  });

  it("lets groups be picked together, keeping one", () => {
    expect(pickBoard(boards, ["a"], "b")).toEqual(["a", "b"]);
    expect(pickBoard(boards, ["a", "b"], "a")).toEqual(["b"]);
    expect(pickBoard(boards, ["b"], "b")).toEqual(["b"]);
  });

  it("never picks the old Public board", () => {
    expect(pickBoard(boards, ["p"], "m")).toEqual(["p"]);
    expect(pickBoard(boards, ["m"], "a")).toEqual(["a"]);
  });
});

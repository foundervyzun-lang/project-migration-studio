import { describe, expect, it } from "vitest";
import { addSearch, readSearches, SEARCH_HISTORY_MAX } from "@/lib/search-history";

describe("recent searches", () => {
  it("keeps earlier searches when a new one is added", () => {
    expect(addSearch(["alice"], "bob")).toEqual(["bob", "alice"]);
  });
  it("moves a repeated search to the top without duplicating it", () => {
    expect(addSearch(["bob", "Alice"], "alice")).toEqual(["alice", "bob"]);
  });
  it("caps the list", () => {
    let list: string[] = [];
    for (let i = 0; i < 30; i++) list = addSearch(list, `q${i}`);
    expect(list).toHaveLength(SEARCH_HISTORY_MAX);
  });
  it("survives corrupt storage", () => {
    expect(readSearches({ getItem: () => "{bad" })).toEqual([]);
  });
});

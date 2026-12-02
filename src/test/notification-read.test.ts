import { describe, expect, it } from "vitest";
import { applyReadThrough } from "@/lib/notification-read";
describe("Activity badge cutoff", () => {
  it("clears three old unread notifications to zero", () => {
    const rows = [1, 2, 3].map(n => ({ id: n, created_at: "2026-11-29T14:19:00+00:00", is_read: false }));
    expect(applyReadThrough(rows, "2026-11-29T14:20:00.000Z").filter(n => !n.is_read)).toHaveLength(0);
  });
  it("preserves a genuinely new unread notification and masks stale refetches", () => {
    const rows = [{ created_at: "2026-11-29T14:19:59.999Z", is_read: false }, { created_at: "2026-11-29T14:20:00.001Z", is_read: false }];
    expect(applyReadThrough(rows, "2026-11-29T14:20:00.000Z").map(n => n.is_read)).toEqual([true, false]);
  });
});
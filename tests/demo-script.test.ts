import { describe, expect, it } from "vitest";
import { DEMO_CALL, DEMO_STEPS, isExampleOnly } from "@/lib/demo/script";
import { isPublicRoute } from "@/lib/route-access";

describe("example demo", () => {
  it("stays public and never names a real inbox", () => {
    expect(isPublicRoute("/demo")).toBe(true);
    expect(isExampleOnly(DEMO_STEPS)).toBe(true);
    expect(DEMO_CALL.some((line) => line.text.includes("minute 26"))).toBe(true);
    expect(DEMO_STEPS.map((step) => step.id)).toEqual(["lead", "call", "inbox", "triage", "booked", "noshow", "reactivation", "ads"]);
  });
});

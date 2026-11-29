import { scoreBant, type BantScore } from "@/lib/agent/team";

export type TriageBand = "hot" | "warm" | "cold";

/**
 * Coaching ICP: a practice already doing $20k a month is qualified. $50k is hot
 * even before the rest of BANT shows up in the form text.
 */
export function triageLead(input: { text: string; monthlyRevenue?: number }): { band: TriageBand; bant: BantScore; qualified: boolean } {
  const revenue = Number.isFinite(input.monthlyRevenue) ? Math.max(0, input.monthlyRevenue ?? 0) : 0;
  const money = revenue > 0 ? ` monthly revenue ${revenue}` : "";
  const bant = scoreBant(`${input.text}${money}`);
  const budget = bant.budget || revenue >= 20000;
  let fit = bant.fit;
  if (revenue >= 50000) fit = Math.max(fit, 85);
  else if (revenue >= 20000) fit = Math.max(fit, 60);
  else if (revenue >= 10000 && !bant.budget) fit = Math.min(100, fit + 15);
  const scored = { ...bant, budget, fit };
  let band: TriageBand = scored.fit >= 75 && (scored.budget || scored.timing) ? "hot" : scored.fit >= 50 ? "warm" : "cold";
  if (revenue >= 50000) band = "hot";
  else if (revenue >= 20000 && band === "cold") band = "warm";
  return { band, bant: scored, qualified: band !== "cold" };
}

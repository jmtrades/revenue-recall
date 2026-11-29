/**
 * Sandboxed presentation script. Every person, number, and dollar here is
 * example data. Nothing in this file is a phone number we dial or an inbox
 * we email.
 */

export interface DemoLine {
  at: number;
  who: "Jess" | "Maya";
  text: string;
}

export interface DemoStep {
  id: string;
  at: number;
  caption: string;
  narration: string;
}

export const DEMO_CALL: DemoLine[] = [
  { at: 0, who: "Jess", text: "Hey, is this Maya? It's Jess from Revenue Recall. You just left the offer workshop at minute 26. I'm the AI setter, and this call is the demo. Got two minutes?" },
  { at: 7, who: "Maya", text: "Yeah, this is Maya. I run Northstar Coaching. We do about forty-eight thousand a month." },
  { at: 14, who: "Jess", text: "Got it. Are you the one who decides, and is filling the calendar the problem this month?" },
  { at: 20, who: "Maya", text: "I decide. Yes — leads come in and then we go quiet." },
  { at: 26, who: "Jess", text: "I'll text you a 15-minute link the moment we hang up. I won't read it out loud. Thursday at 10?" },
  { at: 32, who: "Maya", text: "Thursday works." },
];

export const DEMO_STEPS: DemoStep[] = [
  { id: "lead", at: 0, caption: "Example lead", narration: "An example Instagram lead and a webinar leave at minute 26 land together. Nothing is sent." },
  { id: "call", at: 1, caption: "Jess calls", narration: "Jess calls within seconds. This is a recorded example in Matilda's voice settings, not a live phone call." },
  { id: "inbox", at: 2, caption: "Inbox", narration: "The text, email, and Instagram reply show up in one thread." },
  { id: "triage", at: 3, caption: "Triage", narration: "BANT marks Maya hot. A colder example stays on the list so you can see the difference." },
  { id: "booked", at: 4, caption: "Booked", narration: "The build call lands on the calendar." },
  { id: "noshow", at: 5, caption: "No-show", narration: "Maya misses it. Jess rebooks instead of dropping the lead." },
  { id: "reactivation", at: 6, caption: "Reactivation", narration: "An approved draft wakes an old example list. Quiet hours and STOP still apply. Nothing sends." },
  { id: "ads", at: 7, caption: "Ads", narration: "Cost per lead, cost per qualified lead, booked calls, show rate, and recovered revenue tick up on example numbers." },
];

export const DEMO_DURATION = DEMO_STEPS.length;

export function visibleSteps(index: number): DemoStep[] {
  return DEMO_STEPS.filter((_, i) => i <= index);
}

export function isExampleOnly(steps: DemoStep[]): boolean {
  const blob = JSON.stringify(steps) + JSON.stringify(DEMO_CALL);
  return !/jmtrades1990@gmail\.com|juniorcontentai@gmail\.com/i.test(blob) && blob.includes("example");
}

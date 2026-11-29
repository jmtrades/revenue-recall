import { setterFirstMessage } from "@/lib/voice/setter-agent";

export type CallScenario = "setter_demo" | "webinar_leave" | "speed_to_lead" | "follow_up" | "no_show" | "reactivation" | "inbound" | "demo";

export interface CallVars {
  firstName: string;
  offer: string;
  business: string;
  revenue: string;
  bookingUrl: string;
  scenario: CallScenario;
  reason: string;
  webinarName: string;
  priorSummary: string;
  context: string;
}

export function scenarioFirstMessage(vars: Pick<CallVars, "scenario" | "firstName" | "webinarName" | "reason">): string {
  const who = vars.firstName.trim() || "there";
  const why = vars.reason.trim();
  switch (vars.scenario) {
    case "webinar_leave":
      return `Hey, is this ${who}? It's Jess from Revenue Recall. You just left ${vars.webinarName || "the session"}${why ? `. ${why}` : ""}. I'm the AI setter. Got a minute, or should I text the replay and a time?`;
    case "speed_to_lead":
      return `Hey, is this ${who}? It's Jess from Revenue Recall. You just reached out, so I'm calling while it's fresh. I'm the AI setter. Got two minutes?`;
    case "no_show":
      return `Hey, is this ${who}? It's Jess from Revenue Recall. We missed each other for the build call. I'm the AI setter. Want me to text a new time?`;
    case "reactivation":
      return `Hey, is this ${who}? It's Jess from Revenue Recall. It's been a while. I'm the AI setter. Is this still on your list?`;
    case "follow_up":
      return `Hey, is this ${who}? It's Jess from Revenue Recall, following up${why ? ` about ${why}` : ""}. I'm the AI setter. Got a minute?`;
    case "inbound":
      return `Hey, this is Jess from Revenue Recall. I'm the AI setter. What can I help you with?`;
    case "demo":
      return `Hey, this is Jess from Revenue Recall. I'm the AI setter, and this is a short test call. You can hang up any time.`;
    default:
      return setterFirstMessage(who);
  }
}

export function classifyCallOutcome(text: string): "booked" | "opt_out" | "voicemail" | "continue" {
  const blob = text.toLowerCase();
  if (/\b(stop|unsubscribe|do not call|don't call|take me off|remove me)\b/.test(blob)) return "opt_out";
  if (/\b(voicemail|answering machine|left a message|mailbox)\b/.test(blob)) return "voicemail";
  if (/\b(booked|scheduled|calendar|see you then|locked in|i'?ll take (the|that) time)\b/.test(blob)) return "booked";
  return "continue";
}

export function verifiedDialSet(raw = process.env.TWILIO_VERIFIED_NUMBERS): Set<string> {
  const list = (raw ?? "").split(",").map((item) => item.replace(/\D/g, "")).filter((item) => item.length >= 10);
  return new Set(list.length ? list : ["16502885280", "447359365661"]);
}

/** Trial accounts may only ring numbers Twilio has already verified. */
export function bookingLink(): string {
  const raw = (process.env.BOOKING_URL || "").trim();
  if (/^https?:\/\//i.test(raw)) return raw.replace(/\/+$/, "");
  const configured = (process.env.RENDER_EXTERNAL_URL || process.env.NEXT_PUBLIC_SITE_URL || "").trim().replace(/\/+$/, "");
  const origin = /^https:\/\//i.test(configured) && !/localhost|127\.0\.0\.1/.test(configured)
    ? configured
    : "https://revenue-recall-relaunch.onrender.com";
  return `${origin}/build-call`;
}

export function trialBlocksDial(phone: string, trial = process.env.TWILIO_TRIAL !== "0" && Boolean(process.env.TWILIO_ACCOUNT_SID)): boolean {
  if (!trial) return false;
  const digits = phone.replace(/\D/g, "");
  return ![...verifiedDialSet()].some((n) => n === digits);
}

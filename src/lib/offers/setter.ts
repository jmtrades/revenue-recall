import type { SendResult } from "@/lib/comms";
import { OFFERS, blockedEmail, type OfferId } from "@/lib/offers/catalog";
import { setterFirstMessage, setterVoicemail } from "@/lib/voice/setter-agent";

export type ChannelStatus = "queued" | "sent" | "failed" | "logged" | "skipped" | "blocked" | "skipped_no_provider" | "after_call";

export interface SetterPlan {
  offer: OfferId;
  call: ChannelStatus;
  sms: ChannelStatus;
  email: ChannelStatus;
  reason: string;
  bookingUrl: string;
}

const DEFAULT_VERIFIED = ["+16502885280", "+447359365661"];

export function verifiedNumbers(raw = process.env.TWILIO_VERIFIED_NUMBERS): Set<string> {
  const list = (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return new Set(list.length ? list : DEFAULT_VERIFIED);
}

function digits(phone: string): string {
  return phone.replace(/\D/g, "");
}

/** BOOKING_URL when it is absolute. Otherwise the live site's build-call page. */
export function absoluteBookingUrl(explicit?: string): string {
  const raw = (explicit || process.env.BOOKING_URL || "").trim();
  if (/^https?:\/\//i.test(raw)) return raw.replace(/\/+$/, "");
  const configured = (process.env.RENDER_EXTERNAL_URL || process.env.NEXT_PUBLIC_SITE_URL || "").trim().replace(/\/+$/, "");
  const origin = /^https:\/\//i.test(configured) && !/localhost|127\.0\.0\.1/.test(configured)
    ? configured
    : "https://revenue-recall-relaunch.onrender.com";
  return `${origin}/build-call`;
}

export function firstNameOf(name: string): string {
  return name.trim().split(/\s+/)[0] || "there";
}

export function planSetterOutreach(input: {
  email?: string;
  phone?: string;
  test?: boolean;
  voiceReady?: boolean;
  smsViaTwilio?: boolean;
  emailReady?: boolean;
  verified?: Set<string>;
  bookingUrl?: string;
}): SetterPlan {
  const bookingUrl = absoluteBookingUrl(input.bookingUrl);
  const base = { offer: "setter-demo" as const, bookingUrl };
  if (blockedEmail(input.email)) {
    return { ...base, call: "blocked", sms: "blocked", email: "blocked", reason: "blocked_inbox" };
  }
  if (input.test) {
    return { ...base, call: "logged", sms: "logged", email: "logged", reason: "test_mode" };
  }
  const known = input.verified ?? verifiedNumbers();
  const phone = digits(input.phone ?? "");
  const verified = [...known].some((n) => digits(n) === phone && phone.length >= 10);
  const email: ChannelStatus = input.email ? (input.emailReady === false ? "skipped_no_provider" : "queued") : "skipped";
  const trial = Boolean(input.voiceReady || input.smsViaTwilio);
  if (phone && trial && !verified) {
    return {
      ...base,
      call: input.voiceReady ? "skipped" : "skipped_no_provider",
      sms: "skipped",
      email,
      reason: "twilio_trial_unverified",
    };
  }
  const call: ChannelStatus = !input.voiceReady ? "skipped_no_provider" : phone ? "queued" : "skipped";
  const sms: ChannelStatus = !input.phone ? "skipped" : input.smsViaTwilio === false && !input.voiceReady ? "skipped_no_provider" : "queued";
  const reason = call === "queued" ? "calling" : call === "skipped_no_provider" ? "no_voice_transport" : "ready";
  return { ...base, call, sms, email, reason };
}

/** What the admin page should show after a provider answers. */
export function honestStatus(result: Pick<SendResult, "status" | "provider" | "detail">): { status: ChannelStatus; detail: string } {
  if (result.provider === "log" || result.status === "logged") return { status: "skipped_no_provider", detail: result.detail || "skipped_no_provider" };
  if (result.status === "failed") return { status: "failed", detail: result.detail || "failed" };
  return { status: "queued", detail: result.detail || result.status };
}

/** Sent when the call ends, which is when Jess says the link is coming. */
export function afterCallSms(name: string, bookingUrl: string): string {
  const who = firstNameOf(name);
  const link = absoluteBookingUrl(bookingUrl);
  return `Hey ${who}, it's Jess from Revenue Recall. Here's the 15-minute link I mentioned: ${link} Reply STOP to opt out.`;
}

export function twilioTrialActive(): boolean {
  return process.env.TWILIO_TRIAL !== "0";
}

export function setterMessage(name: string, bookingUrl: string): { sms: string; emailSubject: string; emailBody: string; opener: string; voicemail: string } {
  const who = firstNameOf(name);
  const link = absoluteBookingUrl(bookingUrl);
  return {
    opener: setterFirstMessage(who),
    voicemail: setterVoicemail(who),
    sms: `Hey ${who}, it's Jess from Revenue Recall. Just tried you for your setter demo. Want me to call back now, or grab 15 min here: ${link}? Reply STOP to opt out.`,
    emailSubject: "Your setter demo",
    emailBody: `Hey ${who},\n\nIt's Jess from Revenue Recall. I just tried you for the setter demo. I'm the AI setter, and the call is the demo.\n\nIf now's a bad time, grab 15 minutes here:\n\n${link}\n\nReply if you'd rather I called back.`,
  };
}

export const SETTER_SOURCE = OFFERS["setter-demo"].source;

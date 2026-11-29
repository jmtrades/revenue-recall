import { createHmac, timingSafeEqual } from "node:crypto";
import { setterFirstMessage } from "@/lib/voice/setter-agent";

const DEMO_TWIML = "demo.twilio.com";

export interface CallContext {
  firstName: string;
  offer: string;
  business: string;
  revenue: string;
  bookingUrl: string;
  to: string;
  from: string;
  opener: string;
  voicemail: string;
}

export function publicCallOrigin(): string {
  const candidates = [process.env.RENDER_EXTERNAL_URL, process.env.NEXT_PUBLIC_SITE_URL];
  for (const raw of candidates) {
    const value = (raw ?? "").trim().replace(/\/+$/, "");
    if (/^https:\/\//i.test(value) && !/localhost|127\.0\.0\.1/.test(value)) return value;
  }
  if (process.env.NODE_ENV === "production") return "https://revenue-recall-relaunch.onrender.com";
  return "";
}

export function twimlSecret(): string {
  return process.env.TWILIO_AUTH_TOKEN || process.env.COMMS_WEBHOOK_TOKEN || "";
}

export function signTwiml(params: Record<string, string>, secret: string): string {
  const body = Object.keys(params).sort().map((key) => `${key}=${params[key]}`).join("&");
  return createHmac("sha256", secret).update(body).digest("base64url");
}

export function twimlSignatureOk(params: Record<string, string>, signature: string, secret: string): boolean {
  if (!secret || !signature) return false;
  const expected = signTwiml(params, secret);
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

function clip(value: string, max: number): string {
  return value.replace(/[\r\n]+/g, " ").trim().slice(0, max);
}

export function callContextFromQuery(query: URLSearchParams): CallContext {
  const firstName = clip(query.get("fn") || "there", 40);
  return {
    firstName,
    offer: clip(query.get("offer") || "setter-demo", 40),
    business: clip(query.get("biz") || "", 80),
    revenue: clip(query.get("rev") || "", 20),
    bookingUrl: clip(query.get("book") || "", 300),
    to: clip(query.get("to") || "", 20),
    from: clip(query.get("from") || "", 20),
    opener: clip(query.get("op") || setterFirstMessage(firstName), 500),
    voicemail: clip(query.get("vm") || "", 300),
  };
}

/** Signed URL Twilio fetches for the call. Never the Twilio demo document. */
export function signedTwimlUrl(origin: string, ctx: CallContext, secret: string): string {
  const base = origin.replace(/\/+$/, "");
  const params: Record<string, string> = {
    fn: ctx.firstName,
    offer: ctx.offer,
    biz: ctx.business,
    rev: ctx.revenue,
    book: ctx.bookingUrl,
    to: ctx.to,
    from: ctx.from,
    op: ctx.opener,
    vm: ctx.voicemail,
  };
  const sig = signTwiml(params, secret);
  const search = new URLSearchParams({ ...params, sig });
  const url = `${base}/api/voice/twiml?${search.toString()}`;
  if (url.includes(DEMO_TWIML)) throw new Error("Refusing the Twilio demo URL");
  return url;
}

export function xmlEscape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Spoken fallback when no Conversational AI agent is configured. */
export function fallbackTwiml(input: { playUrl?: string; opener: string; gatherUrl: string }): string {
  const inner = input.playUrl
    ? `<Play>${xmlEscape(input.playUrl)}</Play>`
    : `<Say>${xmlEscape(input.opener)}</Say>`;
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="speech dtmf" timeout="5" speechTimeout="auto" action="${xmlEscape(input.gatherUrl)}" method="POST">${inner}</Gather><Hangup/></Response>`;
}

export function gatherTwiml(line: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${xmlEscape(line)}</Say><Hangup/></Response>`;
}

const clips = new Map<string, { bytes: Uint8Array; mime: string; exp: number }>();

export function putCallClip(id: string, bytes: Uint8Array, mime: string): void {
  const now = Date.now();
  for (const [key, clip] of clips) if (clip.exp < now) clips.delete(key);
  clips.set(id, { bytes, mime, exp: now + 5 * 60_000 });
}

export function getCallClip(id: string): { bytes: Uint8Array; mime: string } | null {
  const clip = clips.get(id);
  if (!clip || clip.exp < Date.now()) return null;
  return clip;
}

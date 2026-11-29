import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { withGuard } from "@/lib/api/guard";
import { rateLimit, clientKey } from "@/lib/ratelimit";
import { elevenRegisterCall } from "@/lib/voice/eleven-outbound";
import { setterFirstMessage } from "@/lib/voice/setter-agent";
import { synthesizeSpeech } from "@/lib/voice/tts";
import {
  callContextFromQuery,
  fallbackTwiml,
  gatherTwiml,
  publicCallOrigin,
  putCallClip,
  signTwiml,
  signedTwimlUrl,
  twimlSecret,
  twimlSignatureOk,
  type CallContext,
} from "@/lib/voice/twiml";

export const dynamic = "force-dynamic";

function xml(body: string): NextResponse {
  return new NextResponse(body, { headers: { "Content-Type": "text/xml; charset=utf-8" } });
}

function paramsOf(url: URL): Record<string, string> {
  const params: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    if (key !== "sig") params[key] = value;
  });
  return params;
}

function authorized(url: URL): boolean {
  return twimlSignatureOk(paramsOf(url), url.searchParams.get("sig") ?? "", twimlSecret());
}

function originOf(url: URL): string {
  return publicCallOrigin() || `${url.protocol}//${url.host}`;
}

function gatherAction(url: URL, ctx: CallContext): string {
  const next = new URL(signedTwimlUrl(originOf(url), ctx, twimlSecret()));
  next.pathname = "/api/voice/twiml/gather";
  return next.toString();
}

async function answer(req: Request): Promise<NextResponse> {
  if (!rateLimit(clientKey(req, "twiml"), 60, 60_000).ok) return xml(gatherTwiml("Too many calls. Try again in a minute."));
  const url = new URL(req.url);
  if (!authorized(url)) return xml(gatherTwiml("This call link isn't valid."));
  const ctx = callContextFromQuery(url.searchParams);
  const agentId = process.env.ELEVENLABS_AGENT_ID;
  if (agentId && process.env.ELEVENLABS_API_KEY) {
    const twiml = await elevenRegisterCall({
      agentId,
      from: ctx.from,
      to: ctx.to,
      vars: { firstName: ctx.firstName, offer: ctx.offer, business: ctx.business, revenue: ctx.revenue, bookingUrl: ctx.bookingUrl },
    }).catch(() => null);
    if (twiml && !twiml.includes("demo.twilio.com")) return xml(twiml);
  }
  const opener = ctx.opener || setterFirstMessage(ctx.firstName);
  let playUrl = "";
  try {
    const audio = await synthesizeSpeech({ text: opener, voiceId: process.env.ELEVENLABS_VOICE_ID ? `eleven:${process.env.ELEVENLABS_VOICE_ID}` : "eleven:uYXf8XasLslADfZ2MB4u" });
    const id = randomUUID();
    putCallClip(id, new Uint8Array(audio.audio), audio.mime || "audio/mpeg");
    const sig = signTwiml({ id }, twimlSecret());
    playUrl = `${originOf(url)}/api/voice/twiml/audio?id=${encodeURIComponent(id)}&sig=${encodeURIComponent(sig)}`;
  } catch {
    playUrl = "";
  }
  const body = fallbackTwiml({ playUrl: playUrl || undefined, opener, gatherUrl: gatherAction(url, ctx) });
  if (body.includes("demo.twilio.com")) return xml(gatherTwiml(opener));
  return xml(body);
}

export const POST = withGuard(answer);
export const GET = withGuard(answer);

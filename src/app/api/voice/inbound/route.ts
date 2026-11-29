import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { withGuard } from "@/lib/api/guard";
import { rateLimit, clientKey } from "@/lib/ratelimit";
import { elevenRegisterCall } from "@/lib/voice/eleven-outbound";
import { scenarioFirstMessage } from "@/lib/voice/scenarios";
import { fallbackTwiml, gatherTwiml, publicCallOrigin } from "@/lib/voice/twiml";

export const dynamic = "force-dynamic";

function xml(body: string): NextResponse {
  return new NextResponse(body, { headers: { "Content-Type": "text/xml; charset=utf-8" } });
}

function twilioOk(url: string, params: Record<string, string>, signature: string | null): boolean {
  const token = process.env.TWILIO_AUTH_TOKEN || "";
  if (!token || !signature) return false;
  const data = url + Object.keys(params).sort().reduce((acc, key) => acc + key + params[key], "");
  const expected = createHmac("sha1", token).update(data).digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const POST = withGuard(async (req: Request) => {
  if (!rateLimit(clientKey(req, "inbound-voice"), 30, 60_000).ok) return xml(gatherTwiml("Too many calls."));
  const form = await req.formData().catch(() => null);
  const params: Record<string, string> = {};
  form?.forEach((value, key) => {
    if (typeof value === "string") params[key] = value;
  });
  const url = new URL(req.url);
  const publicUrl = `${publicCallOrigin() || `${url.protocol}//${url.host}`}${url.pathname}`;
  if (!twilioOk(publicUrl, params, req.headers.get("x-twilio-signature"))) return xml(gatherTwiml("This line isn't open."));
  const from = params.From || "";
  const to = params.To || "";
  const first = scenarioFirstMessage({ scenario: "inbound", firstName: "there", webinarName: "", reason: "inbound call" });
  const agentId = process.env.ELEVENLABS_AGENT_ID;
  if (agentId && process.env.ELEVENLABS_API_KEY) {
    const twiml = await elevenRegisterCall({
      agentId,
      from,
      to,
      vars: { firstName: "there", offer: "inbound", business: "", revenue: "", bookingUrl: "", scenario: "inbound", reason: "inbound call", firstMessage: first },
    }).catch(() => null);
    if (twiml && !twiml.includes("demo.twilio.com")) return xml(twiml);
  }
  return xml(fallbackTwiml({ opener: first, gatherUrl: `${publicUrl}/gather` }));
});

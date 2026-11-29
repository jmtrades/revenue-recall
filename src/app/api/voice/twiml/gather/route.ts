import { NextResponse } from "next/server";
import { withGuard } from "@/lib/api/guard";
import { gatherTwiml, twimlSecret, twimlSignatureOk } from "@/lib/voice/twiml";

export const dynamic = "force-dynamic";

function xml(body: string): NextResponse {
  return new NextResponse(body, { headers: { "Content-Type": "text/xml; charset=utf-8" } });
}

export const POST = withGuard(async (req: Request) => {
  const url = new URL(req.url);
  const params: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    if (key !== "sig") params[key] = value;
  });
  if (!twimlSignatureOk(params, url.searchParams.get("sig") ?? "", twimlSecret())) {
    return xml(gatherTwiml("This call link isn't valid."));
  }
  const form = await req.formData().catch(() => null);
  const speech = String(form?.get("SpeechResult") ?? "").toLowerCase();
  const digit = String(form?.get("Digits") ?? "");
  const yes = digit === "1" || /\b(yes|yeah|yep|sure|ok|okay|two minutes)\b/.test(speech);
  const line = yes
    ? "Great. I'll text you the link so you don't have to write anything down."
    : "No problem. I'll text you the link in case you want it later.";
  return xml(gatherTwiml(line));
});

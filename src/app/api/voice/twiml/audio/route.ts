import { NextResponse } from "next/server";
import { getCallClip, twimlSecret, twimlSignatureOk } from "@/lib/voice/twiml";

export const dynamic = "force-dynamic";

export function GET(req: Request): NextResponse {
  const url = new URL(req.url);
  const id = url.searchParams.get("id") ?? "";
  if (!twimlSignatureOk({ id }, url.searchParams.get("sig") ?? "", twimlSecret())) {
    return new NextResponse("unauthorized", { status: 401 });
  }
  const clip = getCallClip(id);
  if (!clip) return new NextResponse("gone", { status: 404 });
  return new NextResponse(Buffer.from(clip.bytes), { headers: { "Content-Type": clip.mime, "Cache-Control": "private, max-age=60" } });
}

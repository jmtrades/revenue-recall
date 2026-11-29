import { NextResponse } from "next/server";
import { withGuard } from "@/lib/api/guard";
import { rateLimit, clientKey } from "@/lib/ratelimit";
import { hydrateRemoteStore, flushRemoteWrites } from "@/lib/free/db";
import { resolveProvider } from "@/lib/crm/registry";
import { sendSms } from "@/lib/comms";
import { afterCallSms, honestStatus, verifiedNumbers } from "@/lib/offers/setter";
import { blockedEmail } from "@/lib/offers/catalog";
import { findFollowup, markFollowup } from "@/lib/voice/followups";
import { elevenSignatureOk, parsePostCall } from "@/lib/voice/post-call";
import { listSetterRuns, saveSetterRun } from "@/lib/offers/store";

export const dynamic = "force-dynamic";

function digits(phone: string): string {
  return phone.replace(/\D/g, "");
}

export const POST = withGuard(async (req: Request) => {
  if (!rateLimit(clientKey(req, "eleven-post-call"), 60, 60_000).ok) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }
  const raw = await req.text();
  const secret = process.env.ELEVENLABS_WEBHOOK_SECRET?.trim() ?? "";
  if (secret && !elevenSignatureOk(raw, req.headers.get("elevenlabs-signature") ?? "", secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  let parsedBody: unknown = null;
  try {
    parsedBody = JSON.parse(raw || "null");
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = parsePostCall(parsedBody);
  if (!parsed) return NextResponse.json({ ok: true, ignored: "not_a_call" });
  await hydrateRemoteStore().catch(() => undefined);
  const followup = findFollowup(parsed.conversationId, parsed.phone);
  const phone = followup?.phone || parsed.phone;
  const bookingUrl = followup?.bookingUrl || parsed.bookingUrl;
  const firstName = followup?.firstName || parsed.firstName || "there";
  const provider = await resolveProvider();
  const wanted = digits(phone).slice(-10);
  const contact = wanted.length >= 10
    ? (await provider.listContacts()).find((item) => item.points.some((point) => (point.channel === "phone" || point.channel === "sms") && digits(point.value).slice(-10) === wanted))
    : undefined;
  if (contact) {
    const summary = `Jess call (${parsed.outcome}). ${parsed.summary}${parsed.transcript ? `\n${parsed.transcript}` : ""}`.slice(0, 2000);
    await provider.logActivity({ contactId: contact.id, kind: "call", summary, direction: "outbound", occurredAt: new Date().toISOString() }).catch(() => undefined);
    if (provider.updateContact) {
      await provider.updateContact(contact.id, {
        attributes: { ...contact.attributes, lastCallOutcome: parsed.outcome, lastCallAt: new Date().toISOString(), lastCallSummary: parsed.summary.slice(0, 500) },
      }).catch(() => undefined);
    }
  }
  let sms: "queued" | "skipped" | "failed" | "pending" = followup?.sms === "queued" ? "queued" : "pending";
  let detail = followup?.detail ?? "";
  const verified = [...verifiedNumbers()].some((n) => digits(n) === digits(phone) && digits(phone).length >= 10);
  const trial = process.env.TWILIO_TRIAL !== "0" && Boolean(process.env.TWILIO_ACCOUNT_SID);
  if (followup && followup.sms === "pending" && phone && bookingUrl && !blockedEmail(followup.email)) {
    if (trial && !verified) {
      sms = "skipped";
      detail = "twilio_trial_unverified";
    } else {
      const result = await sendSms(phone, afterCallSms(firstName, bookingUrl)).catch((err: unknown) => ({ status: "failed" as const, provider: "twilio", detail: err instanceof Error ? err.message : "sms failed" }));
      const honest = honestStatus(result);
      sms = honest.status === "failed" ? "failed" : honest.status === "skipped_no_provider" ? "skipped" : "queued";
      detail = honest.detail;
    }
    markFollowup(followup.id, sms, detail);
    const run = listSetterRuns().find((item) => item.phone.replace(/\D/g, "").slice(-10) === wanted);
    if (run) saveSetterRun({ ...run, sms, reason: detail || run.reason });
  }
  await flushRemoteWrites();
  return NextResponse.json({ ok: true, outcome: parsed.outcome, sms, contactId: contact?.id ?? null });
});

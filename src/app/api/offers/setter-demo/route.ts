import { NextResponse } from "next/server";
import { withGuard } from "@/lib/api/guard";
import { rateLimit, clientKey } from "@/lib/ratelimit";
import { captureLead } from "@/lib/leads-capture";
import { resolveProvider } from "@/lib/crm/registry";
import { trackAds } from "@/lib/ads/track";
import { resolveAttribution } from "@/lib/ads/touch";
import { OFFERS, blockedEmail } from "@/lib/offers/catalog";
import { absoluteBookingUrl, firstNameOf, honestStatus, planSetterOutreach, setterMessage } from "@/lib/offers/setter";
import { triageLead } from "@/lib/offers/triage";
import { saveSetterRun } from "@/lib/offers/store";
import { saveFollowup } from "@/lib/voice/followups";
import { placeCall, sendEmail, sendSms } from "@/lib/comms";
import { fireSpeedToLead } from "@/lib/agent/speed-to-lead";
import { flushRemoteWrites, hydrateRemoteStore } from "@/lib/free/db";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const POST = withGuard(async (req: Request) => {
  await hydrateRemoteStore().catch(() => undefined);
  if (!rateLimit(clientKey(req, "setter-demo"), 20, 60_000).ok) {
    return NextResponse.json({ error: "Too many submissions. Wait a moment." }, { status: 429 });
  }
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Missing form." }, { status: 400 });
  if (String(body.website ?? "").trim()) return NextResponse.json({ ok: true, test: true });
  if (body.consent !== true && body.consent !== "yes") {
    return NextResponse.json({ error: "Consent is required before we can contact you." }, { status: 400 });
  }
  const name = String(body.name ?? "").trim().slice(0, 200);
  const email = String(body.email ?? "").trim().toLowerCase().slice(0, 254);
  const phone = String(body.phone ?? "").trim().slice(0, 40);
  const business = String(body.business ?? "").trim().slice(0, 200);
  const monthlyRevenue = Number(body.monthlyRevenue);
  const test = body.test === true || body.test === "true";
  if (!name || !EMAIL_RE.test(email) || phone.replace(/\D/g, "").length < 8) {
    return NextResponse.json({ error: "Name, a valid email, and a phone number are required." }, { status: 400 });
  }
  if (blockedEmail(email)) return NextResponse.json({ error: "This address cannot be used." }, { status: 400 });

  const triage = triageLead({
    text: `${business} ${name} wants the setter demo`,
    monthlyRevenue: Number.isFinite(monthlyRevenue) ? monthlyRevenue : undefined,
  });
  const attr = resolveAttribution(body.attribution, req.headers.get("cookie"));
  const offer = OFFERS["setter-demo"];
  const captured = await captureLead({
    name,
    email,
    phone,
    company: business || undefined,
    value: Number.isFinite(monthlyRevenue) ? monthlyRevenue : undefined,
    source: offer.source,
    notes: `Offer ${offer.id}. Triage ${triage.band}.`,
    dealTitle: `${business || name} — setter demo`,
  });
  const provider = await resolveProvider();
  const contact = (await provider.listContacts()).find((c) => c.id === captured.contactId);
  if (contact && provider.updateContact) {
    await provider.updateContact(contact.id, {
      attributes: { ...contact.attributes, offer: offer.id, triage: triage.band, bookingUrl: absoluteBookingUrl(), monthlyRevenue: Number.isFinite(monthlyRevenue) ? monthlyRevenue : contact.attributes?.monthlyRevenue ?? null },
    }).catch(() => contact);
  }
  await fireSpeedToLead(captured.contactId).catch(() => undefined);
  const tracked = await trackAds({
    name: "Lead",
    eventId: typeof body.eventId === "string" ? body.eventId : undefined,
    attribution: attr,
    email,
    phone,
    personName: name,
    consent: true,
    page: offer.path,
    test,
    offer: offer.id,
    qualified: triage.qualified,
  }).catch(() => null);

  const twilio = Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN);
  const bookingUrl = absoluteBookingUrl();
  const plan = planSetterOutreach({
    email,
    phone,
    test,
    voiceReady: twilio,
    smsViaTwilio: twilio && !process.env.SMS_WEBHOOK_URL,
    emailReady: Boolean(process.env.RESEND_API_KEY || process.env.SENDGRID_API_KEY || process.env.EMAIL_WEBHOOK_URL),
    bookingUrl,
  });
  const copy = setterMessage(name, bookingUrl);
  let call = plan.call;
  let sms = plan.sms;
  let emailStatus = plan.email;
  let reason = plan.reason;
  const vars = {
    firstName: firstNameOf(name),
    offer: offer.id,
    business,
    revenue: Number.isFinite(monthlyRevenue) ? String(monthlyRevenue) : "",
    bookingUrl,
  };
  if (call === "queued") {
    const result = await placeCall(phone, {
      opener: copy.opener,
      voicemail: copy.voicemail,
      context: `Setter demo for ${business || name}. Monthly revenue ${vars.revenue || "unknown"}.`,
      meta: { offer: offer.id },
      dynamic: vars,
    }).catch((err: unknown) => ({ id: "", status: "failed" as const, provider: "twilio", detail: err instanceof Error ? err.message : "call failed" }));
    const honest = honestStatus(result);
    call = honest.status;
    if (honest.status === "failed" || honest.status === "skipped_no_provider") reason = honest.detail;
    if (result.provider === "elevenlabs" && honest.status === "queued") {
      saveFollowup({
        id: ("conversationId" in result ? result.conversationId : undefined) || result.id,
        at: new Date().toISOString(),
        phone,
        firstName: vars.firstName,
        bookingUrl,
        email,
        contactId: captured.contactId,
        sms: "pending",
      });
      sms = "after_call";
    }
  }
  if (sms === "queued") {
    const result = await sendSms(phone, copy.sms).catch((err: unknown) => ({ id: "", status: "failed" as const, provider: "twilio", detail: err instanceof Error ? err.message : "sms failed" }));
    const honest = honestStatus(result);
    sms = honest.status;
    if (honest.status === "failed") reason = honest.detail;
  }
  if (emailStatus === "queued") {
    const result = await sendEmail(email, copy.emailSubject, copy.emailBody).catch((err: unknown) => ({ id: "", status: "failed" as const, provider: "resend", detail: err instanceof Error ? err.message : "email failed" }));
    const honest = honestStatus(result);
    emailStatus = honest.status;
    if (honest.status === "failed") reason = honest.detail;
  }
  saveSetterRun({
    id: tracked?.eventId || captured.contactId,
    at: new Date().toISOString(),
    name,
    email,
    phone,
    business,
    triage: triage.band,
    call,
    sms,
    emailStatus,
    reason,
    test,
  });
  await flushRemoteWrites();
  const res = NextResponse.json({
    ok: true,
    test,
    contactId: captured.contactId,
    eventId: tracked?.eventId,
    triage: triage.band,
    qualified: triage.qualified,
    call,
    sms,
    email: emailStatus,
    reason,
    bookingUrl,
  });
  if (tracked?.eventId) res.cookies.set("rr_ads_pixel", `Lead:${tracked.eventId}`, { path: "/", maxAge: 120, sameSite: "lax" });
  return res;
});

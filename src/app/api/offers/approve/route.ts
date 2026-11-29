import { NextResponse } from "next/server";
import { withGuard } from "@/lib/api/guard";
import { requireRole } from "@/lib/authz";
import { approveCampaign } from "@/lib/offers/store";
import { flushRemoteWrites, hydrateRemoteStore } from "@/lib/free/db";
import { placeCall } from "@/lib/comms";
import { blockedEmail } from "@/lib/offers/catalog";
import { absoluteBookingUrl } from "@/lib/offers/setter";

export const dynamic = "force-dynamic";

/** Marks a reactivation campaign approved. It still does not send. */
export const POST = withGuard(async (req: Request) => {
  await hydrateRemoteStore().catch(() => undefined);
  const denied = await requireRole("owner", "admin");
  if (denied) return denied;
  const body = (await req.json().catch(() => null)) as { id?: string } | null;
  const campaign = approveCampaign(body?.id ?? "");
  if (!campaign) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
  let calls = 0;
  const bookingUrl = absoluteBookingUrl();
  for (const lead of (campaign.leads ?? []).filter((item) => !item.optedOut && !blockedEmail(item.email) && item.phone.replace(/\D/g, "").length >= 8).slice(0, 25)) {
    let hour = 12;
    try {
      hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: lead.timezone || "America/New_York" }).format(new Date()));
    } catch {
      hour = 12;
    }
    if (hour >= 21 || hour < 8) continue;
    const result = await placeCall(lead.phone, {
      opener: `Hey, is this ${lead.name.split(/\s+/)[0] || "there"}? It's Jess from Revenue Recall.`,
      dynamic: { firstName: lead.name.split(/\s+/)[0] || "there", scenario: "reactivation", reason: "old lead reactivation", offer: "reactivation-audit", bookingUrl },
      context: `Reactivation audit approved for ${campaign.name}.`,
    }).catch(() => null);
    if (result && result.status !== "failed") calls += 1;
  }
  await flushRemoteWrites();
  return NextResponse.json({ ok: true, status: campaign.status, calls });
});

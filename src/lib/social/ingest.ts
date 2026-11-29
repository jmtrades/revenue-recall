import { resolveProvider } from "@/lib/crm/registry";
import { detectIntent } from "@/lib/ai/intent";
import { draftReply } from "@/lib/ai/reply";
import { getActiveVoice } from "@/lib/voice";
import { getOrgSettings } from "@/lib/org";
import { getIndustry } from "@/lib/industries";
import { contactPreferredLanguage } from "@/lib/languages";
import { sendReply } from "@/lib/outbound";
import { createOutboxItem } from "@/lib/agent/store";
import { fireSpeedToLead } from "@/lib/agent/speed-to-lead";
import { stopEnrollmentsForContact } from "@/lib/cadence";
import { hasOptedOut, isHardOptOut } from "@/lib/agent/guardrails";
import { planTeamReply, recordTeamEvent } from "@/lib/agent/team";
import { planCommentReply, sendCommentReplies } from "@/lib/social/comment-dm";
import { trackAds } from "@/lib/ads/track";
import { mapLeadgen } from "@/lib/offers/leadgen";
import { OFFERS } from "@/lib/offers/catalog";
import { triageLead } from "@/lib/offers/triage";
import { absoluteBookingUrl, firstNameOf, honestStatus, planSetterOutreach, setterMessage } from "@/lib/offers/setter";
import { saveSetterRun } from "@/lib/offers/store";
import { saveFollowup } from "@/lib/voice/followups";
import { placeCall, sendEmail, sendSms } from "@/lib/comms";
import { isAiConfigured } from "@/lib/ai/client";
import { markDoNotContact } from "@/lib/opt-out";
import { seenInboundEvent, forgetInboundEvent } from "@/lib/inbound-dedup";
import { hydrateRemoteStore } from "@/lib/free/db";
import type { Activity, Contact } from "@/lib/crm/types";
import type { InboundSocialMessage, SocialPlatform } from "@/lib/social/types";

/**
 * Ingest normalized social messages into the unified inbox. For each message we
 * resolve (or create) the contact by their platform identity, log the message to
 * the timeline so it surfaces in the inbox immediately, and raise a follow-up
 * task for brand-new senders so nothing is dropped.
 *
 * Social identities are stored in contact.attributes under `social:<platform>`
 * (the typed ContactChannel union only covers email/phone/sms/whatsapp/linkedin,
 * so this keeps every platform addressable without widening core types). The
 * outbound reply path reads the same attribute to know where to send back.
 */

export function socialAttrKey(platform: SocialPlatform): string {
  return `social:${platform}`;
}

/**
 * The "[Platform]" tag prefixed onto a social message's timeline summary, so the
 * inbox can recover the channel from a note. Shared by the inbound ingest and
 * the outbound reply path so the two formats can never drift apart.
 */
export function platformTag(platform: SocialPlatform): string {
  return platform.charAt(0).toUpperCase() + platform.slice(1);
}

function matchBySocial(contacts: Contact[], platform: SocialPlatform, externalId: string): Contact | undefined {
  const key = socialAttrKey(platform);
  const id = externalId.trim();
  return contacts.find((c) => String(c.attributes?.[key] ?? "").trim() === id && id !== "");
}

export interface SocialIngestResult {
  platform: SocialPlatform;
  contactId?: string;
  created: boolean;
  logged: boolean;
  /** Outbound reply outcome: auto-sent, queued to Approvals, or none. */
  replied?: "sent" | "queued" | false;
  intent?: string;
  /** True when this message was a webhook redelivery we'd already processed. */
  duplicate?: boolean;
}

export async function ingestSocialMessages(messages: InboundSocialMessage[]): Promise<SocialIngestResult[]> {
  await hydrateRemoteStore().catch(() => undefined);
  const provider = (await resolveProvider());
  const writable = provider.info().capabilities.write;
  const contacts = await provider.listContacts().catch(() => [] as Contact[]);
  const results: SocialIngestResult[] = [];

  for (const m of messages) {
    const platform = m.platform;
    // Idempotency: Meta/WhatsApp (and others) redeliver webhooks on any timeout or
    // non-2xx, and can duplicate even on success. Without this, a redelivery
    // re-runs autoReply → a SECOND DM to the prospect, plus a duplicate timeline
    // entry — exactly what the email/SMS routes guard via seenInboundEvent. Keyed
    // per-platform by the stable message id; falls open (no id / no DB) so a real
    // DM is never dropped, and is un-recorded on a processing throw below.
    if (m.externalMessageId && (await seenInboundEvent(platform, m.externalMessageId))) {
      results.push({ platform, created: false, logged: false, duplicate: true });
      continue;
    }
    const key = socialAttrKey(platform);
    let contact = matchBySocial(contacts, platform, m.from.externalId);
    let created = false;

    if (!contact && writable) {
      try {
        contact = await provider.createContact({
          name: m.from.name || m.from.handle || `${cap(platform)} contact`,
          points: [],
          attributes: {
            [key]: m.from.externalId,
            ...(m.from.handle ? { [`${key}:handle`]: m.from.handle } : {}),
            source: platform,
          },
        });
        contacts.push(contact);
        created = true;
      } catch {
        contact = undefined;
      }
    }

    if (!contact) {
      results.push({ platform, created: false, logged: false });
      continue;
    }

    let logged = false;
    let replied: "sent" | "queued" | false = false;
    try {
      // Log the inbound message to the timeline (kind:note keeps within core
      // types; the platform prefix makes the channel unambiguous in the inbox).
      await provider.logActivity({
        contactId: contact.id,
        kind: "note",
        summary: `[${platformTag(platform)}] ${m.text}`,
        direction: "inbound",
        occurredAt: m.at,
      });
      logged = true;

      // A reply ends any active cadence — same rule as the email/SMS inbound
      // path; a DM mid-sequence must stop the drip immediately.
      await stopEnrollmentsForContact(contact.id);

      // Honor opt-out before ANY automated reply or outreach (TCPA/CTIA/CAN-SPAM),
      // exactly like the email/SMS inbound path: if this DM is a hard opt-out
      // ("STOP", "unsubscribe", …) persist a durable do-not-contact flag; if the
      // contact already opted out, suppress. Either way: no auto-reply, no queued
      // reply, no new-lead follow-up task, no speed-to-lead.
      const priorActs: Activity[] = provider.listActivitiesByContact ? await provider.listActivitiesByContact(contact.id).catch(() => []) : [];
      const optedOut = isHardOptOut(m.text) || hasOptedOut(contact, undefined, priorActs);
      if (isHardOptOut(m.text)) await markDoNotContact(provider, contact);

      // New sender → raise a follow-up task so it's never lost, and kick off
      // speed-to-lead (opt-in) just like a fresh inbound email/SMS lead — but never
      // for someone who just opted out.
      if (created && !optedOut) {
        await provider.logActivity({
          contactId: contact.id,
          kind: "task",
          summary: `New ${cap(platform)} message from ${contact.name} — follow up`,
          occurredAt: m.at,
        });
        await fireSpeedToLead(contact.id);
      }

      // Draft a human-voiced reply and send it back on the SAME platform (auto
      // when REPLY_AUTOPILOT=true), or queue it to Approvals — so social is
      // two-way like email/SMS, not a one-way log. Suppressed entirely on opt-out.
      const skipAuto = m.kind === "comment" || m.kind === "lead" || m.kind === "mention";
      if (m.kind === "comment" && m.commentId && !optedOut) {
        const plan = planCommentReply(m.text);
        if (plan.match) {
          const token = process.env.META_PAGE_ACCESS_TOKEN || process.env.IG_TOKEN || process.env.MESSENGER_PAGE_TOKEN;
          await sendCommentReplies({ commentId: m.commentId, publicReply: plan.publicReply, privateReply: plan.privateReply, token }).catch(() => "failed");
        }
      }
      if (m.kind === "lead" && created) {
        const fields = mapLeadgen(m.raw);
        const offer = fields ? OFFERS[fields.offer] : OFFERS["setter-demo"];
        const triage = triageLead({ text: `${fields?.business ?? ""} ${fields?.name ?? contact.name}`, monthlyRevenue: fields?.monthlyRevenue });
        if (fields && provider.updateContact) {
          await provider.updateContact(contact.id, {
            name: fields.name || contact.name,
            company: fields.business || contact.company,
            attributes: { ...contact.attributes, offer: offer.id, triage: triage.band },
          }).catch(() => contact);
        }
        await trackAds({
          name: "Lead",
          eventId: m.externalMessageId,
          personName: fields?.name || contact.name,
          email: fields?.email,
          phone: fields?.phone,
          consent: true,
          offer: offer.id,
          qualified: triage.qualified,
          attribution: { first: null, last: { source: "meta", medium: "lead_ad", campaign: offer.id, content: offer.id, term: "", fbclid: "", gclid: "", ttclid: "", referrer: "", landing: offer.path, at: m.at } },
        }).catch(() => undefined);
        if (offer.id === "setter-demo") {
          const twilio = Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN);
          const bookingUrl = absoluteBookingUrl();
          const plan = planSetterOutreach({
            email: fields?.email,
            phone: fields?.phone,
            voiceReady: twilio,
            smsViaTwilio: twilio && !process.env.SMS_WEBHOOK_URL,
            emailReady: Boolean(process.env.RESEND_API_KEY || process.env.SENDGRID_API_KEY || process.env.EMAIL_WEBHOOK_URL),
            bookingUrl,
          });
          const who = fields?.name || contact.name;
          const copy = setterMessage(who, bookingUrl);
          let call = plan.call;
          let sms = plan.sms;
          let emailStatus = plan.email;
          let reason = plan.reason;
          const vars = { firstName: firstNameOf(who), offer: offer.id, business: fields?.business || "", revenue: fields?.monthlyRevenue ? String(fields.monthlyRevenue) : "", bookingUrl };
          if (call === "queued" && fields?.phone) {
            const result = await placeCall(fields.phone, { opener: copy.opener, voicemail: copy.voicemail, context: "Meta lead ad setter demo", meta: { offer: offer.id }, dynamic: vars }).catch(() => ({ id: "", status: "failed" as const, provider: "twilio", detail: "call failed" }));
            const honest = honestStatus(result);
            call = honest.status;
            if (honest.status === "failed") reason = honest.detail;
            if (result.provider === "elevenlabs" && honest.status === "queued") {
              saveFollowup({ id: ("conversationId" in result ? result.conversationId : undefined) || result.id, at: m.at, phone: fields.phone, firstName: vars.firstName, bookingUrl, email: fields.email, contactId: contact.id, sms: "pending" });
              sms = "after_call";
            }
          }
          if (sms === "queued" && fields?.phone) {
            const result = await sendSms(fields.phone, copy.sms).catch(() => ({ id: "", status: "failed" as const, provider: "twilio", detail: "sms failed" }));
            sms = honestStatus(result).status;
          }
          if (emailStatus === "queued" && fields?.email) {
            const result = await sendEmail(fields.email, copy.emailSubject, copy.emailBody).catch(() => ({ id: "", status: "failed" as const, provider: "resend", detail: "email failed" }));
            emailStatus = honestStatus(result).status;
          }
          saveSetterRun({
            id: m.externalMessageId || contact.id,
            at: m.at,
            name: who,
            email: fields?.email || "",
            phone: fields?.phone || "",
            business: fields?.business || "",
            triage: triage.band,
            call,
            sms,
            emailStatus,
            reason,
          });
        }
        recordTeamEvent({ at: m.at, role: "sdr", outcome: "reply", channel: platform });
      }
      replied = optedOut || skipAuto || !m.text.trim() ? false : await autoReply(contact, platform, m.text, m.at);
    } catch {
      logged = false;
      // Processing threw after we recorded the dedup key — un-record it so the
      // platform's retry can reprocess instead of being silently deduped.
      if (m.externalMessageId) await forgetInboundEvent(platform, m.externalMessageId);
    }

    results.push({ platform, contactId: contact.id, created, logged, replied, intent: detectIntent(m.text) });
  }

  return results;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Draft a reply to an inbound social DM in the rep's voice and either send it
 * back on the same platform (REPLY_AUTOPILOT=true) or queue it to Approvals.
 * Mirrors the email/SMS inbound behavior so every channel is genuinely two-way.
 * Best-effort: a reply failure never breaks ingestion of the message itself.
 */
async function autoReply(contact: Contact, platform: SocialPlatform, incoming: string, at?: string): Promise<"sent" | "queued" | false> {
  try {
    if (contact.attributes?.aiPaused === "true") return false;
    const plan = planTeamReply({
      text: incoming,
      channel: platform,
      seed: contact.id,
      paused: false,
      bookingUrl: typeof contact.attributes?.bookingUrl === "string" ? contact.attributes.bookingUrl : undefined,
    });
    if (plan.optOut || plan.paused) return false;
    const [voice, org] = await Promise.all([getActiveVoice(), getOrgSettings()]);
    const industry = getIndustry(org.industryId);
    let body = plan.body;
    if (isAiConfigured()) {
      const reply = await draftReply({
      channel: "sms", // social DMs are short-form; reuse the SMS register
      contactName: contact.name,
      company: contact.company,
      dealTitle: contact.name,
      industryLabel: industry.label,
      industryId: industry.id,
      incoming,
      voice,
      language: contactPreferredLanguage(contact.attributes, org.language),
    });
      if (reply.body.trim()) body = reply.body;
    }

    if (process.env.REPLY_AUTOPILOT === "true" && body.trim()) {
      const res = await sendReply({ contact, channel: platform, body, lastInboundAt: at });
      if (res.status !== "failed") {
        const provider = (await resolveProvider());
        await provider.logActivity({
          contactId: contact.id,
          kind: "note",
          summary: `[${platformTag(platform)}] ${body}`,
          direction: "outbound",
          occurredAt: new Date().toISOString(),
        });
        recordTeamEvent({ at: new Date().toISOString(), role: plan.role, outcome: plan.role === "setter" ? "booked" : "reply", channel: platform });
        return "sent";
      }
    }

    // Default: queue the drafted reply to Approvals for one-click send.
    await createOutboxItem({ contactId: contact.id, channel: platform, body, source: isAiConfigured() ? "ai" : "template" });
    recordTeamEvent({ at: new Date().toISOString(), role: plan.role, outcome: "reply", channel: platform });
    return "queued";
  } catch {
    return false;
  }
}

/** Resolve a contact's external id for a platform (for the outbound reply path). */
export function socialAddress(contact: Contact, platform: SocialPlatform): string | undefined {
  const v = contact.attributes?.[socialAttrKey(platform)];
  return v ? String(v) : undefined;
}

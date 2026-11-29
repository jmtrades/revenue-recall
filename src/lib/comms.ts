/**
 * Communications layer — provider-agnostic, like the CRM layer. Email, SMS, and
 * voice each resolve a transport in this order:
 *
 *   1. a transport you register in code (setEmailTransport/…)         ← bring your own
 *   2. a generic webhook (EMAIL_WEBHOOK_URL / SMS_WEBHOOK_URL / …)     ← connect anything, no code
 *   3. a built-in adapter if its keys are set (Resend, SendGrid, Twilio — all optional)
 *   4. the "log" transport: record to the timeline instead of sending  ← zero-config demo
 *
 * Nothing is required and nothing is locked to one vendor: point the webhook at
 * your own gateway / automation tool / provider, or implement a transport. The
 * whole app works end to end on the log fallback and goes live the moment you
 * connect a transport — no upstream changes.
 */

import { appendEmailCompliance, appendSmsCompliance, complianceConfig } from "@/lib/compliance";
import { brandedEmailHtml } from "@/lib/email-brand";
import { elevenOutboundCall, type OutboundVars } from "@/lib/voice/eleven-outbound";
import { bookingLink, scenarioFirstMessage, trialBlocksDial, type CallScenario, type CallVars } from "@/lib/voice/scenarios";
import { saveFollowup } from "@/lib/voice/followups";
import { publicCallOrigin, signedTwimlUrl, twimlSecret, type CallContext } from "@/lib/voice/twiml";

export type ChannelKind = "email" | "sms" | "voice";

export interface SendResult {
  id: string;
  status: "sent" | "queued" | "logged" | "failed";
  provider: string;
  detail?: string;
  conversationId?: string;
}

/**
 * Map a transport result to the run-ledger outcome. A real provider (Twilio,
 * webhook) returns "queued" on accept — that's a genuine send, so it counts as
 * "sent"; only the log-fallback transport returns "logged" (nothing dialed).
 * Pure; keeps the autopilot ledger + activity feed honest about real outreach.
 */
export function sendOutcome(status: SendResult["status"]): "sent" | "logged" | "skipped" {
  if (status === "failed") return "skipped";
  if (status === "logged") return "logged";
  return "sent"; // "sent" | "queued"
}

export interface ChannelStatus {
  email: { provider: string; live: boolean };
  sms: { provider: string; live: boolean };
  voice: { provider: string; live: boolean };
}

export interface EmailMessage {
  to: string;
  subject: string;
  body: string;
  from?: string;
  /** Optional branded HTML alternative (product mail only). The plaintext
   *  `body` is always sent too and remains the source of truth. */
  html?: string;
}
export interface SmsMessage {
  to: string;
  body: string;
  /** Caller ID — this org's own "from" number, so every org texts from their
   *  own number; falls back to OUTBOUND_FROM_NUMBER / TWILIO_FROM_NUMBER. */
  from?: string;
}
export interface VoiceCall {
  to: string;
  /** Caller ID — this org's own "from" number. Lets every org call from their
   *  own number; falls back to OUTBOUND_FROM_NUMBER when absent. */
  from?: string;
  /** Who/what the call is about — fed to the in-house agent's brain so it talks
   *  like it knows the prospect (ignored by transports that don't run our agent). */
  context?: string;
  /** Neural-voice id to speak in (e.g. a rep's cloned voice). */
  voiceId?: string;
  /** Personalized opening line. */
  opener?: string;
  /** A short spoken voicemail to leave if the call reaches an answering machine.
   *  Carried in the gateway payload; spoken when machine-detection signals voicemail. */
  voicemail?: string;
  /** Opaque per-call metadata (e.g. contactId/dealId) the gateway echoes back to
   *  /api/calls/log so the transcript attaches to the right record. */
  meta?: Record<string, string>;
  /** ISO 639-1 language the call should be conducted in (STT + the agent's
   *  replies). Only sent for languages the live-call stack supports; absent
   *  means English. */
  lang?: string;
  /** Passed into the ElevenLabs agent as dynamic variables. */
  dynamic?: {
    firstName?: string;
    offer?: string;
    business?: string;
    revenue?: string;
    bookingUrl?: string;
    scenario?: CallScenario;
    reason?: string;
    webinarName?: string;
    priorSummary?: string;
    context?: string;
  };
  /** Human delivery for the gateway: model + ElevenLabs voice settings. */
  voice?: {
    stability: number;
    similarityBoost: number;
    style: number;
    speakerBoost: boolean;
    callModel: string;
    voicemailModel: string;
  };
}

export interface EmailTransport { id: string; available(): boolean; send(m: EmailMessage): Promise<SendResult> }
export interface SmsTransport { id: string; available(): boolean; send(m: SmsMessage): Promise<SendResult> }
export interface VoiceTransport { id: string; available(): boolean; place(c: VoiceCall): Promise<SendResult> }

function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.length > 0 ? v : undefined;
}

// ---- registry: bring your own transport (highest priority) ----
let customEmail: EmailTransport | null = null;
let customSms: SmsTransport | null = null;
let customVoice: VoiceTransport | null = null;

export function setEmailTransport(t: EmailTransport | null): void { customEmail = t; }
export function setSmsTransport(t: SmsTransport | null): void { customSms = t; }
export function setVoiceTransport(t: VoiceTransport | null): void { customVoice = t; }

// ---- generic webhook: connect any provider with zero code ----
async function postWebhook(url: string, payload: Record<string, unknown>): Promise<{ id?: string; status?: string }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = env("COMMS_WEBHOOK_TOKEN");
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(15_000) });
  const json = (await res.json().catch(() => ({}))) as { id?: string; status?: string; message?: string };
  if (!res.ok) throw new Error(json.message ?? `webhook ${res.status}`);
  return { id: json.id, status: json.status };
}

const logResult = (): SendResult => ({ id: `log_${Date.now()}`, status: "logged", provider: "log" });

// ---- built-in email transports ----

// The default placeholder from earlier scaffolding — sending from it (an
// unverified domain) bounces or lands in spam, so it must never be used live.
const PLACEHOLDER_FROM = "sales@example.com";

/** A real, configured sender address — EMAIL_FROM that isn't the placeholder. */
export function configuredEmailFrom(): string | undefined {
  const v = env("EMAIL_FROM");
  return v && v !== PLACEHOLDER_FROM ? v : undefined;
}

const resendEmail: EmailTransport = {
  // Needs BOTH the API key AND a real from-address: sending from an unverified
  // domain just bounces, so without a configured EMAIL_FROM email is NOT "live"
  // (it falls through to logging) rather than silently failing every send.
  id: "resend",
  available: () => Boolean(env("RESEND_API_KEY")) && Boolean(configuredEmailFrom()),
  async send({ to, subject, body, from, html }) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: from ?? configuredEmailFrom(), to, subject, text: body, ...(html ? { html } : {}) }),
        signal: AbortSignal.timeout(15_000),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!res.ok) throw new Error(`${res.status}: ${json.message ?? "Resend rejected the email"}`);
      return { id: json.id ?? "resend", status: "queued", provider: "resend" };
    } catch (e) {
      return { id: "", status: "failed", provider: "resend", detail: e instanceof Error ? e.message : "send failed" };
    }
  },
};

const sendgridEmail: EmailTransport = {
  id: "sendgrid",
  available: () => Boolean(env("SENDGRID_API_KEY")) && Boolean(configuredEmailFrom()),
  async send({ to, subject, body, from, html }) {
    try {
      const res = await fetch("https://api.sendgrid.com/v3/mail/send", {
        method: "POST",
        headers: { Authorization: `Bearer ${env("SENDGRID_API_KEY")}`, "Content-Type": "application/json" },
        // SendGrid requires text/plain before text/html in the content array.
        body: JSON.stringify({ personalizations: [{ to: [{ email: to }] }], from: { email: from ?? configuredEmailFrom() }, subject, content: [{ type: "text/plain", value: body }, ...(html ? [{ type: "text/html", value: html }] : [])] }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`${res.status}: SendGrid rejected the email`);
      return { id: res.headers.get("x-message-id") ?? "sendgrid", status: "queued", provider: "sendgrid" };
    } catch (e) {
      return { id: "", status: "failed", provider: "sendgrid", detail: e instanceof Error ? e.message : "send failed" };
    }
  },
};

const webhookEmail: EmailTransport = {
  id: "webhook",
  available: () => Boolean(env("EMAIL_WEBHOOK_URL")),
  async send({ to, subject, body, from, html }) {
    try {
      const r = await postWebhook(env("EMAIL_WEBHOOK_URL")!, { channel: "email", to, subject, body, from: from ?? configuredEmailFrom(), ...(html ? { html } : {}) });
      return { id: r.id ?? "webhook", status: "sent", provider: "webhook" };
    } catch (e) {
      return { id: "", status: "failed", provider: "webhook", detail: e instanceof Error ? e.message : "send failed" };
    }
  },
};

// ---- built-in Twilio (optional) ----
/** Trial caller ID used when TWILIO_FROM_NUMBER is unset. */
const TRIAL_TWILIO_FROM = "+17622405708";

function platformCallerId(): string {
  return env("TWILIO_FROM_NUMBER") || TRIAL_TWILIO_FROM;
}

function twilioReady(): boolean {
  return Boolean(env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN"));
}
async function twilioRequest(path: string, form: Record<string, string>): Promise<{ sid?: string; status?: string }> {
  const sid = env("TWILIO_ACCOUNT_SID")!;
  const auth = Buffer.from(`${sid}:${env("TWILIO_AUTH_TOKEN")!}`).toString("base64");
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/${path}`, {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const code = json.code != null ? String(json.code) : String(res.status);
    const message = (json.message as string) ?? "Twilio rejected the request";
    throw new Error(`${code}: ${message}`);
  }
  return { sid: json.sid as string, status: json.status as string };
}

const webhookSms: SmsTransport = {
  id: "webhook",
  available: () => Boolean(env("SMS_WEBHOOK_URL")),
  async send({ to, body, from }) {
    try {
      const r = await postWebhook(env("SMS_WEBHOOK_URL")!, { channel: "sms", to, body, from: from ?? env("OUTBOUND_FROM_NUMBER") });
      return { id: r.id ?? "webhook", status: "sent", provider: "webhook" };
    } catch (e) {
      return { id: "", status: "failed", provider: "webhook", detail: e instanceof Error ? e.message : "send failed" };
    }
  },
};

const twilioSms: SmsTransport = {
  id: "twilio",
  available: twilioReady,
  async send({ to, body, from }) {
    try {
      // Per-org caller ID wins; TWILIO_FROM_NUMBER is the platform fallback
      // (guaranteed present by twilioReady()).
      const r = await twilioRequest("Messages.json", { To: to, From: from || platformCallerId(), Body: body });
      return { id: r.sid ?? "twilio", status: "queued", provider: "twilio" };
    } catch (e) {
      return { id: "", status: "failed", provider: "twilio", detail: e instanceof Error ? e.message : "send failed" };
    }
  },
};

const webhookVoice: VoiceTransport = {
  id: "webhook",
  available: () => Boolean(env("VOICE_WEBHOOK_URL")),
  async place({ to, from, context, voiceId, opener, voicemail, meta, lang, voice }) {
    try {
      // Undefined fields are dropped by JSON.stringify, so this stays compatible
      // with any gateway; our in-house call-gateway uses context/voiceId/opener/voicemail/meta/lang.
      const r = await postWebhook(env("VOICE_WEBHOOK_URL")!, { channel: "voice", to, from: from ?? env("OUTBOUND_FROM_NUMBER"), context, voiceId, opener, voicemail, meta, lang, voice });
      return { id: r.id ?? "webhook", status: "queued", provider: "webhook" };
    } catch (e) {
      return { id: "", status: "failed", provider: "webhook", detail: e instanceof Error ? e.message : "call failed" };
    }
  },
};

function callVars(call: VoiceCall): OutboundVars & { scenario: CallScenario } {
  const scenario = call.dynamic?.scenario || "setter_demo";
  const firstName = call.dynamic?.firstName || "there";
  const vars: CallVars = {
    firstName,
    offer: call.dynamic?.offer || call.meta?.offer || "",
    business: call.dynamic?.business || "",
    revenue: call.dynamic?.revenue || "",
    bookingUrl: call.dynamic?.bookingUrl || bookingLink(),
    scenario,
    reason: call.dynamic?.reason || "",
    webinarName: call.dynamic?.webinarName || "",
    priorSummary: call.dynamic?.priorSummary || "",
    context: call.dynamic?.context || call.context || "",
  };
  return { ...vars, firstMessage: call.opener || scenarioFirstMessage(vars) };
}

function answerUrl(call: VoiceCall): string {
  const configured = env("CALL_TWIML_URL");
  if (configured && !configured.includes("demo.twilio.com")) return configured;
  const origin = publicCallOrigin() || "https://revenue-recall-relaunch.onrender.com";
  const secret = twimlSecret();
  if (!secret) return "";
  const ctx: CallContext = {
    firstName: call.dynamic?.firstName || "there",
    offer: call.dynamic?.offer || call.meta?.offer || "setter-demo",
    business: call.dynamic?.business || "",
    revenue: call.dynamic?.revenue || "",
    bookingUrl: call.dynamic?.bookingUrl || "",
    to: call.to,
    from: call.from || platformCallerId(),
    opener: call.opener || "",
    voicemail: call.voicemail || "",
  };
  return signedTwimlUrl(origin, ctx, secret);
}

const twilioVoice: VoiceTransport = {
  id: "twilio",
  available: twilioReady,
  async place(call) {
    const agentId = env("ELEVENLABS_AGENT_ID");
    const phoneNumberId = env("ELEVENLABS_PHONE_NUMBER_ID") || env("ELEVENLABS_AGENT_PHONE_NUMBER_ID");
    if (agentId && phoneNumberId && env("ELEVENLABS_API_KEY")) {
      if (call.meta?.aiPaused === "true") return { id: "", status: "failed", provider: "elevenlabs", detail: "ai_paused" };
      if (trialBlocksDial(call.to)) return { id: "", status: "failed", provider: "elevenlabs", detail: "twilio_trial_unverified" };
      const vars = callVars(call);
      const native = await elevenOutboundCall({ agentId, agentPhoneNumberId: phoneNumberId, to: call.to, vars });
      if (native.status === "queued") {
        saveFollowup({
          id: native.conversationId || native.callSid || `call_${Date.now()}`,
          at: new Date().toISOString(),
          phone: call.to,
          firstName: vars.firstName,
          bookingUrl: vars.bookingUrl,
          contactId: call.meta?.contactId,
          scenario: vars.scenario,
          sms: "pending",
        });
      }
      return {
        id: native.callSid || native.conversationId || "elevenlabs",
        status: native.status === "queued" ? "queued" : "failed",
        provider: "elevenlabs",
        detail: native.detail,
        conversationId: native.conversationId,
      };
    }
    const url = answerUrl(call);
    if (!url) return { id: "", status: "failed", provider: "twilio", detail: "no_voice_url" };
    try {
      const r = await twilioRequest("Calls.json", { To: call.to, From: call.from || platformCallerId(), Url: url, Method: "POST" });
      return { id: r.sid ?? "twilio", status: r.status === "failed" ? "failed" : "queued", provider: "twilio", detail: r.status };
    } catch (e) {
      return { id: "", status: "failed", provider: "twilio", detail: e instanceof Error ? e.message : "call failed" };
    }
  },
};

// ---- resolution (custom → webhook → built-in → log) ----
function resolveEmail(): EmailTransport | null {
  for (const t of [customEmail, webhookEmail, resendEmail, sendgridEmail]) if (t && t.available()) return t;
  return null;
}
function resolveSms(): SmsTransport | null {
  for (const t of [customSms, webhookSms, twilioSms]) if (t && t.available()) return t;
  return null;
}
function resolveVoice(): VoiceTransport | null {
  for (const t of [customVoice, webhookVoice, twilioVoice]) if (t && t.available()) return t;
  return null;
}

export function channelStatus(): ChannelStatus {
  const e = resolveEmail();
  const s = resolveSms();
  const v = resolveVoice();
  return {
    email: { provider: e?.id ?? "log", live: Boolean(e) },
    sms: { provider: s?.id ?? "log", live: Boolean(s) },
    voice: { provider: v?.id ?? "log", live: Boolean(v) },
  };
}

export async function sendEmail(
  to: string,
  subject: string,
  body: string,
  opts?: { unsubscribeUrl?: string | null; compliance?: { orgName?: string; address?: string }; internal?: boolean; cta?: { label: string; url: string } },
): Promise<SendResult> {
  const t = resolveEmail();
  // Compliance footer (unsubscribe + per-org address) applied at the single send
  // boundary, so every outbound path is covered regardless of who composed it.
  // Internal product mail (digests, reminders) isn't commercial outreach: no
  // CAN-SPAM footer, and definitely not the prospect-facing 'Reply "unsubscribe"'
  // line, which on an internal digest is a reply that does nothing.
  const compliant = opts?.internal ? body : appendEmailCompliance(body, opts?.unsubscribeUrl, complianceConfig(opts?.compliance));
  // Product mail (internal) ships a branded HTML alternative alongside the text
  // part, with an optional prominent CTA button. Prospect outreach stays
  // plaintext-only on purpose: a personal email in the rep's voice must not look
  // like a campaign.
  const html = opts?.internal ? brandedEmailHtml({ subject, body: compliant, cta: opts?.cta }) : undefined;
  if (!t) return logResult();
  try {
    return await t.send({ to, subject, body: compliant, html });
  } catch (e) {
    // No Resend (or a transport that throws) must not take down a recovery tick.
    return { id: "", status: "logged", provider: "log", detail: e instanceof Error ? e.message : "email unavailable" };
  }
}

export async function sendSms(to: string, body: string, opts: { from?: string } = {}): Promise<SendResult> {
  const t = resolveSms();
  const compliant = appendSmsCompliance(body);
  return t ? t.send({ to, body: compliant, from: opts.from }) : logResult();
}

/** Place an outbound call via the resolved voice transport, else log it.
 *  `opts` (context/voiceId/opener) is passed to the in-house agent gateway so
 *  the AI knows who it's calling and why; transports that don't run our agent
 *  simply ignore it. */
export async function placeCall(to: string, opts: Omit<VoiceCall, "to"> = {}): Promise<SendResult> {
  const t = resolveVoice();
  return t ? t.place({ to, ...opts }) : logResult();
}

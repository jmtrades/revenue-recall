import { createHmac, timingSafeEqual } from "node:crypto";

export interface ParsedPostCall {
  kind: "transcription" | "failure";
  conversationId: string;
  phone: string;
  firstName: string;
  bookingUrl: string;
  outcome: string;
  summary: string;
  transcript: string;
}

function dict(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** ElevenLabs signs `t=unix,v0=hex` over `${timestamp}.${rawBody}`. */
export function elevenSignatureOk(rawBody: string, header: string, secret: string, now = Date.now()): boolean {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(",").map((piece) => {
    const [key, ...rest] = piece.trim().split("=");
    return [key, rest.join("=")];
  }));
  const timestamp = parts.t ?? "";
  const signature = parts.v0 ?? "";
  if (!/^\d+$/.test(timestamp) || !signature) return false;
  const age = Math.abs(now - Number(timestamp) * 1000);
  if (age > 30 * 60_000) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function parsePostCall(body: unknown): ParsedPostCall | null {
  const root = dict(body);
  if (!root) return null;
  const type = str(root.type);
  const data = dict(root.data) ?? root;
  const init = dict(data.conversation_initiation_client_data);
  const vars = dict(init?.dynamic_variables) ?? {};
  const meta = dict(data.metadata);
  const phoneCall = dict(meta?.phone_call);
  const phone = str(phoneCall?.external_number) || str(data.to_number) || str(data.phone) || str(vars.phone);
  const transcriptRows = Array.isArray(data.transcript) ? data.transcript : [];
  const transcript = transcriptRows.map((row) => {
    const item = dict(row);
    if (!item) return "";
    const who = str(item.role) === "agent" ? "Jess" : "Caller";
    const line = str(item.message) || str(item.text);
    return line ? `${who}: ${line}` : "";
  }).filter(Boolean).join("\n").slice(0, 4000);
  const analysis = dict(data.analysis);
  const failure = str(data.failure_reason) || str(data.reason);
  const kind = type === "call_initiation_failure" || failure ? "failure" : type === "post_call_transcription" || transcript ? "transcription" : "";
  if (!kind) return null;
  return {
    kind,
    conversationId: str(data.conversation_id) || str(root.conversation_id) || str(data.call_sid),
    phone,
    firstName: str(vars.first_name),
    bookingUrl: str(vars.booking_url),
    outcome: failure || str(analysis?.call_successful) || str(data.status) || kind,
    summary: str(analysis?.transcript_summary) || failure || "Call finished.",
    transcript,
  };
}

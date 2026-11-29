import { setterAgentPayload, type AgentPayload } from "@/lib/voice/setter-agent";

export interface OutboundVars {
  firstName: string;
  offer: string;
  business: string;
  revenue: string;
  bookingUrl: string;
  scenario?: string;
  reason?: string;
  webinarName?: string;
  priorSummary?: string;
  context?: string;
  firstMessage?: string;
}

export interface ElevenCallResult {
  callSid: string;
  conversationId: string;
  status: "queued" | "failed";
  detail?: string;
}

function key(): string | undefined {
  const value = process.env.ELEVENLABS_API_KEY;
  return value && value.length > 0 ? value : undefined;
}

export function dynamicVariables(vars: OutboundVars): Record<string, string> {
  return {
    first_name: vars.firstName || "there",
    offer: vars.offer || "",
    business: vars.business || "",
    revenue: vars.revenue || "",
    booking_url: vars.bookingUrl || "",
    scenario: vars.scenario || "setter_demo",
    reason: vars.reason || "",
    webinar_name: vars.webinarName || "",
    prior_summary: (vars.priorSummary || "").slice(0, 500),
    context: (vars.context || "").slice(0, 800),
  };
}

export function initiationData(vars: OutboundVars, allowOverride = true): Record<string, unknown> {
  const data: Record<string, unknown> = { dynamic_variables: dynamicVariables(vars) };
  if (allowOverride && vars.firstMessage) {
    data.conversation_config_override = { agent: { first_message: vars.firstMessage, language: "en" } };
  }
  return data;
}

export function outboundCallBody(input: { agentId: string; agentPhoneNumberId: string; to: string; vars: OutboundVars; allowOverride?: boolean }): Record<string, unknown> {
  return {
    agent_id: input.agentId,
    agent_phone_number_id: input.agentPhoneNumberId,
    to_number: input.to,
    conversation_initiation_client_data: initiationData(input.vars, input.allowOverride !== false),
  };
}

export function registerCallBody(input: { agentId: string; from: string; to: string; vars: OutboundVars }): Record<string, unknown> {
  return {
    agent_id: input.agentId,
    from_number: input.from,
    to_number: input.to,
    direction: "outbound",
    conversation_initiation_client_data: initiationData(input.vars),
  };
}

async function elevenPost(path: string, body: unknown): Promise<{ ok: boolean; status: number; text: string; json: Record<string, unknown> | null }> {
  const apiKey = key();
  if (!apiKey) return { ok: false, status: 0, text: "no_key", json: null };
  const res = await fetch(`https://api.elevenlabs.io${path}`, {
    method: "POST",
    headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, text, json };
}

/** ElevenLabs places the call on a number already imported to the agent. */
export async function elevenOutboundCall(input: { agentId: string; agentPhoneNumberId: string; to: string; vars: OutboundVars }): Promise<ElevenCallResult> {
  let res = await elevenPost("/v1/convai/twilio/outbound-call", outboundCallBody(input));
  if (!res.ok && /override/i.test(res.text)) {
    res = await elevenPost("/v1/convai/twilio/outbound-call", outboundCallBody({ ...input, allowOverride: false }));
  }
  if (!res.ok) {
    const detail = typeof res.json?.message === "string" ? res.json.message : res.text.slice(0, 180) || `elevenlabs_${res.status}`;
    return { callSid: "", conversationId: "", status: "failed", detail: `${res.status}: ${detail}` };
  }
  const callSid = String(res.json?.callSid ?? res.json?.call_sid ?? "");
  const conversationId = String(res.json?.conversation_id ?? res.json?.conversationId ?? "");
  return { callSid, conversationId, status: "queued" };
}

/** Twilio already dialed. ElevenLabs returns the TwiML that bridges the agent. */
export async function elevenRegisterCall(input: { agentId: string; from: string; to: string; vars: OutboundVars }): Promise<string | null> {
  const res = await elevenPost("/v1/convai/twilio/register-call", registerCallBody(input));
  if (!res.ok) return null;
  if (res.text.includes("<Response")) return res.text;
  const twiml = res.json?.twiml ?? res.json?.twiml_response;
  return typeof twiml === "string" && twiml.includes("<Response") ? twiml : null;
}

export function agentUpsertBody(modelId?: string): AgentPayload {
  return setterAgentPayload(modelId);
}

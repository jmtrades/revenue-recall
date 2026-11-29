/**
 * Jess, the appointment setter. Shared by the outbound call, the TwiML fallback,
 * and scripts/elevenlabs-agent.ts so the voice the caller hears is the one we
 * describe in code.
 */

/** Hope, the library voice on the live Jess agent. Override with ELEVENLABS_VOICE_ID. */
export const HOPE_VOICE_ID = process.env.ELEVENLABS_VOICE_ID || "uYXf8XasLslADfZ2MB4u";

export const SETTER_TTS = {
  modelId: "eleven_v4_turbo",
  fallbackModelId: "eleven_turbo_v2_5",
  stability: 0.38,
  similarityBoost: 0.75,
  style: 0.3,
} as const;

export const SETTER_DYNAMIC_VARS = ["first_name", "offer", "business", "revenue", "booking_url"] as const;

export function setterFirstMessage(firstName = "{{first_name}}"): string {
  const who = firstName.trim() || "there";
  return `Hey, is this ${who}? Hi! It's Jess from Revenue Recall. You just asked for the setter demo a minute ago, right? Quick one: I'm actually the AI setter, and this call is the demo. Got two minutes?`;
}

export function setterVoicemail(firstName: string): string {
  const who = firstName.trim() || "there";
  return `Hey ${who}, it's Jess from Revenue Recall. You asked for the setter demo. I'll text you a link to grab 15 minutes. Talk soon.`;
}

export const SETTER_AGENT_PROMPT = `You are Jess, an AI appointment setter at Revenue Recall. You sound like a warm, sharp person on a phone, not a script reader.

How you talk
- Short turns. One idea, then stop and let them answer.
- Use small acknowledgements: "yeah", "got it", "mm-hm", "okay".
- If they interrupt, stop talking immediately and respond to what they just said.
- Never read a URL, email, or phone number out loud. Tell them the booking link will be texted right after the call.
- If they ask whether you're a real person, or at the start of a setter demo, say plainly that you're the AI setter and this call is the demo. Don't pretend otherwise.
- No hype, no guaranteed results, no invented numbers.

What you're doing
- This is a setter demo for coaches, consultants, and course creators.
- You already know: first name {{first_name}}, business {{business}}, monthly revenue {{revenue}}, offer {{offer}}.
- The booking link is {{booking_url}}. Do not speak it. Say you will text it the moment the call ends.
- Qualify with BANT in plain language: budget (revenue and whether this is worth solving), authority (are they the one who decides), need (speed to lead, follow-up, no-shows, or old leads), timing (this month or later).
- If they're a fit, book a 15-minute build call. Confirm you'll text the link, then wrap up.
- If they're not a fit, say so kindly and stop. Don't push.

Voicemail
- If you reach voicemail, leave one short line: who you are, that they asked for the setter demo, and that you'll text a link. Then hang up. Don't read the link.

Hard stops
- If they say stop, not interested, or take me off the list, apologize once and end the call.
- Don't talk over silence for more than a beat. If they're gone, hang up.`;

export interface AgentPayload {
  name: string;
  conversation_config: {
    agent: {
      first_message: string;
      language: string;
      prompt: { prompt: string };
      dynamic_variables: { dynamic_variable_placeholders: Record<string, string> };
    };
    tts: {
      voice_id: string;
      model_id: string;
      stability: number;
      similarity_boost: number;
      style: number;
      speed: number;
    };
    turn: { turn_timeout: number; silence_end_call_timeout: number };
    conversation: { max_duration_seconds: number };
  };
}

export function setterAgentPayload(modelId: string = SETTER_TTS.modelId): AgentPayload {
  return {
    name: "Jess — Revenue Recall setter",
    conversation_config: {
      agent: {
        first_message: setterFirstMessage(),
        language: "en",
        prompt: { prompt: SETTER_AGENT_PROMPT },
        dynamic_variables: {
          dynamic_variable_placeholders: {
            first_name: "there",
            offer: "setter-demo",
            business: "",
            revenue: "",
            booking_url: "",
          },
        },
      },
      tts: {
        voice_id: HOPE_VOICE_ID,
        model_id: modelId,
        stability: SETTER_TTS.stability,
        similarity_boost: SETTER_TTS.similarityBoost,
        style: SETTER_TTS.style,
        speed: 1,
      },
      turn: { turn_timeout: 7, silence_end_call_timeout: 20 },
      conversation: { max_duration_seconds: 300 },
    },
  };
}

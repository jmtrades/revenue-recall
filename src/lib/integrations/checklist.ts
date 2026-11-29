import { channelStatus } from "@/lib/comms";
import { convaiConfigured } from "@/lib/voice/convai";
import { twilioTrialActive } from "@/lib/offers/setter";

export interface CheckItem {
  id: string;
  label: string;
  ok: boolean;
  next: string;
}

/** What still has to be connected before a live workspace matches the demo. */
export function integrationChecklist(): CheckItem[] {
  const channels = channelStatus();
  const twilio = Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN);
  const upgraded = twilio && !twilioTrialActive();
  const meta = Boolean(process.env.META_PIXEL_ID && process.env.META_CAPI_TOKEN);
  const voice = convaiConfigured() && Boolean(process.env.ELEVENLABS_PHONE_NUMBER_ID || process.env.ELEVENLABS_AGENT_PHONE_NUMBER_ID);
  return [
    {
      id: "twilio",
      label: "Twilio upgraded",
      ok: upgraded,
      next: twilio
        ? "The account is still on a trial, so a trial notice can block Jess. Upgrade Twilio, then set TWILIO_TRIAL=0."
        : "Add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM_NUMBER.",
    },
    {
      id: "meta",
      label: "Meta connected",
      ok: meta,
      next: "Set META_PIXEL_ID and META_CAPI_TOKEN so lead events can be deduped. Ad spend is still entered by you.",
    },
    {
      id: "elevenlabs",
      label: "ElevenLabs agent",
      ok: voice,
      next: "Set ELEVENLABS_API_KEY, ELEVENLABS_AGENT_ID, and ELEVENLABS_PHONE_NUMBER_ID. Voice minutes come from the ElevenLabs plan.",
    },
    {
      id: "resend",
      label: "Resend email",
      ok: channels.email.live,
      next: "Set RESEND_API_KEY and a real EMAIL_FROM address so email leaves the log.",
    },
  ];
}

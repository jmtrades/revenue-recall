import { describe, expect, it } from "vitest";
import { outboundCallBody } from "@/lib/voice/eleven-outbound";
import { elevenSignatureOk, parsePostCall } from "@/lib/voice/post-call";
import { JESSICA_VOICE_ID, SETTER_TTS, setterAgentPayload } from "@/lib/voice/setter-agent";
import { fallbackTwiml, signTwiml, signedTwimlUrl, twimlSignatureOk } from "@/lib/voice/twiml";
import { createHmac } from "node:crypto";
import { isNamedTestLead } from "@/lib/offers/purge-test-leads";

describe("Jess outbound voice", () => {
  it("builds the ElevenLabs outbound-call body and never a second agent id", () => {
    const body = outboundCallBody({
      agentId: "agent_0301m8m4cxd1eqr9sxfcq0fvbnk0",
      agentPhoneNumberId: "phnum_2001m8m4dhqafpj9850acc77kmey",
      to: "+15555550100",
      vars: { firstName: "Sam", offer: "setter-demo", business: "Coaching", revenue: "50000", bookingUrl: "https://revenue-recall-relaunch.onrender.com/build-call" },
    });
    expect(body.agent_id).toBe("agent_0301m8m4cxd1eqr9sxfcq0fvbnk0");
    expect(body.agent_phone_number_id).toBe("phnum_2001m8m4dhqafpj9850acc77kmey");
    expect(body.to_number).toBe("+15555550100");
    const vars = (body.conversation_initiation_client_data as { dynamic_variables: Record<string, string> }).dynamic_variables;
    expect(vars.first_name).toBe("Sam");
    expect(vars.booking_url).toContain("https://");
  });

  it("keeps Jessica's voice settings and refuses the Twilio demo document", () => {
    const agent = setterAgentPayload();
    expect(agent.conversation_config.tts.voice_id).toBe(JESSICA_VOICE_ID);
    expect(agent.conversation_config.tts.model_id).toBe(SETTER_TTS.modelId);
    expect(agent.conversation_config.tts.stability).toBeCloseTo(0.38);
    expect(agent.conversation_config.tts.style).toBeCloseTo(0.3);
    const url = signedTwimlUrl("https://revenue-recall-relaunch.onrender.com", {
      firstName: "Sam", offer: "setter-demo", business: "Coaching", revenue: "20000",
      bookingUrl: "https://revenue-recall-relaunch.onrender.com/build-call",
      to: "+15555550100", from: "+17622405708", opener: "Hey, is this Sam?", voicemail: "text you a link",
    }, "secret");
    expect(url).not.toContain("demo.twilio.com");
    expect(fallbackTwiml({ opener: "Hey", gatherUrl: "https://revenue-recall-relaunch.onrender.com/api/voice/twiml/gather", playUrl: "https://revenue-recall-relaunch.onrender.com/api/voice/twiml/audio?id=1" })).toContain("<Play>");
    expect(fallbackTwiml({ opener: "Hey", gatherUrl: "https://example.com/gather" })).not.toContain("demo.twilio.com");
  });

  it("reads a post-call transcript and checks the signature", () => {
    const parsed = parsePostCall({
      type: "post_call_transcription",
      data: {
        conversation_id: "conv_1",
        transcript: [{ role: "agent", message: "I'll text the link." }, { role: "user", message: "Yes" }],
        analysis: { transcript_summary: "Booked.", call_successful: "success" },
        metadata: { phone_call: { external_number: "+15555550100" } },
        conversation_initiation_client_data: { dynamic_variables: { first_name: "Sam", booking_url: "https://revenue-recall-relaunch.onrender.com/build-call" } },
      },
    });
    expect(parsed?.kind).toBe("transcription");
    expect(parsed?.transcript).toContain("Jess:");
    expect(parsed?.firstName).toBe("Sam");
    const raw = JSON.stringify({ type: "post_call_transcription" });
    const timestamp = "1700000000";
    const sig = createHmac("sha256", "whsec").update(`${timestamp}.${raw}`).digest("hex");
    expect(elevenSignatureOk(raw, `t=${timestamp},v0=${sig}`, "whsec", 1700000000 * 1000)).toBe(true);
    expect(elevenSignatureOk(raw, `t=${timestamp},v0=nope`, "whsec", 1700000000 * 1000)).toBe(false);
    const params = { fn: "Sam" };
    const signed = signTwiml(params, "secret");
    expect(twimlSignatureOk(params, signed, "secret")).toBe(true);
  });

  it("recognises only the named Grok test leads", () => {
    expect(isNamedTestLead({ id: "c_new_mx237ykh1", name: "Someone" })).toBe(true);
    expect(isNamedTestLead({ id: "c_other", name: "Grok Test" })).toBe(true);
    expect(isNamedTestLead({ id: "c_other", name: "Grok Unverified" })).toBe(true);
    expect(isNamedTestLead({ id: "c_real", name: "Sam Coach" })).toBe(false);
  });
});

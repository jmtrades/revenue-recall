import { describe, expect, it } from "vitest";
import { outboundCallBody } from "@/lib/voice/eleven-outbound";
import { elevenSignatureOk, parsePostCall } from "@/lib/voice/post-call";
import { HOPE_VOICE_ID, SETTER_TTS, setterAgentPayload } from "@/lib/voice/setter-agent";
import { fallbackTwiml, signTwiml, signedTwimlUrl, twimlSignatureOk } from "@/lib/voice/twiml";
import { createHmac } from "node:crypto";
import { isNamedTestLead } from "@/lib/offers/purge-test-leads";
import { classifyCallOutcome, scenarioFirstMessage, trialBlocksDial } from "@/lib/voice/scenarios";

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

  it("uses Hope on eleven_v4_turbo and refuses the Twilio demo document", () => {
    const agent = setterAgentPayload();
    expect(agent.conversation_config.tts.voice_id).toBe(HOPE_VOICE_ID);
    expect(agent.conversation_config.tts.model_id).toBe("eleven_v4_turbo");
    expect(SETTER_TTS.modelId).toBe("eleven_v4_turbo");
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

  it("fits the opening line to the scenario and blocks unverified trial dials", () => {
    expect(scenarioFirstMessage({ scenario: "webinar_leave", firstName: "Sam", webinarName: "Offer workshop", reason: "left the webinar at minute 26" })).toContain("minute 26");
    expect(scenarioFirstMessage({ scenario: "no_show", firstName: "Sam", webinarName: "", reason: "" })).toContain("missed each other");
    expect(classifyCallOutcome("please stop calling")).toBe("opt_out");
    expect(classifyCallOutcome("left a voicemail")).toBe("voicemail");
    expect(classifyCallOutcome("we're booked for Thursday")).toBe("booked");
    expect(trialBlocksDial("+15555550100", true)).toBe(true);
    expect(trialBlocksDial("+16502885280", true)).toBe(false);
  });

  it("recognises only the named Grok test leads", () => {
    expect(isNamedTestLead({ id: "c_new_mx237ykh1", name: "Someone" })).toBe(true);
    expect(isNamedTestLead({ id: "c_other", name: "Grok Test" })).toBe(true);
    expect(isNamedTestLead({ id: "c_other", name: "Grok Unverified" })).toBe(true);
    expect(isNamedTestLead({ id: "c_real", name: "Sam Coach" })).toBe(false);
  });
});

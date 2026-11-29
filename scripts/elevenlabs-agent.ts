/**
 * Update the existing Jess agent. This never creates an agent.
 *
 *   ELEVENLABS_API_KEY=... ELEVENLABS_AGENT_ID=agent_... UPDATE=1 npx tsx scripts/elevenlabs-agent.ts
 *
 * Without UPDATE=1 it prints the id and exits. The phone number id already
 * imported on Render is ELEVENLABS_PHONE_NUMBER_ID.
 */
import { setterAgentPayload, SETTER_TTS } from "../src/lib/voice/setter-agent";

const key = process.env.ELEVENLABS_API_KEY?.trim();
const agentId = process.env.ELEVENLABS_AGENT_ID?.trim();

if (!key) {
  console.error("Set ELEVENLABS_API_KEY first.");
  process.exit(1);
}
if (!agentId) {
  console.error("Refusing to create a second agent. Set ELEVENLABS_AGENT_ID to update the existing one.");
  process.exit(1);
}
if (process.env.UPDATE !== "1") {
  console.log(`ELEVENLABS_AGENT_ID=${agentId}`);
  console.log("Set UPDATE=1 to patch this agent. A new agent will not be created.");
  process.exit(0);
}

async function eleven(path: string, method: string, body?: unknown): Promise<{ ok: boolean; status: number; text: string }> {
  const res = await fetch(`https://api.elevenlabs.io${path}`, {
    method,
    headers: { "xi-api-key": key!, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { ok: res.ok, status: res.status, text: await res.text() };
}

const flash = await eleven(`/v1/convai/agents/${agentId}`, "PATCH", setterAgentPayload(SETTER_TTS.modelId));
if (!flash.ok && (flash.status === 400 || flash.status === 422)) {
  const turbo = await eleven(`/v1/convai/agents/${agentId}`, "PATCH", setterAgentPayload(SETTER_TTS.fallbackModelId));
  if (!turbo.ok) {
    console.error(`ElevenLabs ${turbo.status}: ${turbo.text.slice(0, 240)}`);
    process.exit(1);
  }
  console.log(`Voice model ${SETTER_TTS.modelId} was rejected. Used ${SETTER_TTS.fallbackModelId}.`);
} else if (!flash.ok) {
  console.error(`ElevenLabs ${flash.status}: ${flash.text.slice(0, 240)}`);
  process.exit(1);
}

console.log(`Updated ELEVENLABS_AGENT_ID=${agentId}`);
console.log("Post-call webhook: https://revenue-recall-relaunch.onrender.com/api/voice/eleven/post-call");

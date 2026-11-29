import { resolveProvider } from "@/lib/crm/registry";
import { flushRemoteWrites, getFreeDb, hydrateRemoteStore } from "@/lib/free/db";
import type { SetterRun } from "@/lib/offers/store";

const NAMES = new Set(["grok test", "grok unverified"]);

export function isNamedTestLead(input: { id: string; name: string }): boolean {
  return NAMES.has(input.name.trim().toLowerCase()) || input.id.startsWith("c_new_mx237");
}

/** Removes the named Grok demo contacts and their setter-run rows. Idempotent. */
export async function purgeNamedTestLeads(): Promise<{ contacts: number; runs: number }> {
  await hydrateRemoteStore().catch(() => undefined);
  const provider = await resolveProvider();
  const contacts = (await provider.listContacts()).filter((contact) => isNamedTestLead(contact));
  const opps = await provider.listOpportunities();
  for (const contact of contacts) {
    for (const opp of opps.filter((item) => item.contactId === contact.id)) {
      await provider.deleteOpportunity?.(opp.id);
    }
    await provider.deleteContact?.(contact.id);
  }
  const db = getFreeDb();
  const runs = db?.readDoc<SetterRun[]>("local", "setter-runs") ?? [];
  const kept = runs.filter((run) => !NAMES.has(run.name.trim().toLowerCase()));
  if (db && kept.length !== runs.length) db.writeDoc("local", "setter-runs", kept);
  await flushRemoteWrites();
  return { contacts: contacts.length, runs: runs.length - kept.length };
}

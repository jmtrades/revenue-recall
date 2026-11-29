import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader, Card } from "@/components/ui";
import { teamReport } from "@/lib/agent/team";
import { listTranscripts } from "@/lib/voice/followups";
import { hydrateRemoteStore, refreshRemoteDocs } from "@/lib/free/db";
import { getSessionRole } from "@/lib/authz";
import { isAuthRequired } from "@/lib/config";
import { isAiConfigured } from "@/lib/ai/client";
import { JOBS } from "@/lib/offers/catalog";

export const metadata = { title: "Sales team — Revenue Recall" };
export const dynamic = "force-dynamic";

const LABEL: Record<string, string> = {
  sdr: "Speed-to-lead SDR",
  setter: "Setter",
  closer: "Closer assist",
  recovery: "Drop-off recovery",
  reactivation: "Reactivation",
};

export default async function TeamPage() {
  const role = await getSessionRole();
  if (isAuthRequired() && role !== "owner" && role !== "admin") redirect("/dashboard");
  await hydrateRemoteStore().catch(() => undefined);
  await refreshRemoteDocs().catch(() => undefined);
  const rows = teamReport();
  const calls = listTranscripts().slice(0, 12);
  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Sales team"
        subtitle="Five roles share one timeline per lead. With an Anthropic key they write the line. Without it they use the tested templates. AI pauses when a lead says STOP or you set aiPaused on the contact."
      />
      <p className="mb-4 text-sm text-muted">Writer: {isAiConfigured() ? "Anthropic" : "Templates"}.</p>
      <div className="mb-4 grid gap-2 sm:grid-cols-2">
        {JOBS.map((job) => (
          <div key={job.id} className="rounded-xl border border-border bg-surface px-3 py-3 text-sm font-medium text-fg">{job.label}</div>
        ))}
      </div>
      <Card title="Per agent">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="py-2 font-medium">Role</th>
              <th className="py-2 font-medium">Replies</th>
              <th className="py-2 font-medium">Booked</th>
              <th className="py-2 font-medium">Recovered</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.role} className="border-t border-border">
                <td className="py-2 text-fg">{LABEL[row.role]}</td>
                <td className="py-2 tabular-nums">{row.replies}</td>
                <td className="py-2 tabular-nums">{row.booked}</td>
                <td className="py-2 tabular-nums">{row.recovered}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card className="mt-4" title="Call transcripts">
        {calls.length === 0 ? <p className="text-sm text-muted">No Jess calls yet. A finished call shows the transcript here and in the inbox thread.</p> : (
          <ul className="space-y-3 text-sm">
            {calls.map((call) => (
              <li key={call.id} className="border-b border-border py-2">
                <p className="font-medium text-fg">{call.name} · {call.scenario} · {call.outcome}</p>
                <p className="mt-1 whitespace-pre-wrap text-muted">{call.transcript || call.summary}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="mt-4 text-sm text-muted">Reply rate and booked rate are these counts over the replies that role sent. Recovered revenue stays on the Results page, where the money is recorded.</p>
      <p className="mt-4 text-sm"><Link href="/admin" className="text-brand hover:underline">Back to admin</Link></p>
    </div>
  );
}

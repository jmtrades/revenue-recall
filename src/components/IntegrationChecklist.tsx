import { integrationChecklist } from "@/lib/integrations/checklist";

export function IntegrationChecklist() {
  const items = integrationChecklist();
  return (
    <section className="rounded-2xl border border-border bg-surface p-4" aria-label="Integration status">
      <h2 className="text-sm font-semibold text-fg">Setup</h2>
      <ul className="mt-3 space-y-3">
        {items.map((item) => (
          <li key={item.id} className="text-sm">
            <p className="font-medium text-fg">{item.ok ? "Ready" : "Needs a step"} · {item.label}</p>
            {item.ok ? null : <p className="text-muted">{item.next}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

import type { MetadataRoute } from "next";
import { INDUSTRIES } from "@/lib/industries";
import { SITE_URL as BASE } from "@/lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    { url: BASE, lastModified: now, changeFrequency: "weekly", priority: 1 },
    { url: `${BASE}/pricing`, lastModified: now, changeFrequency: "monthly", priority: 0.9 },
    { url: `${BASE}/webinar-leak`, lastModified: now, changeFrequency: "weekly", priority: 0.95 },
    { url: `${BASE}/setter-demo`, lastModified: now, changeFrequency: "weekly", priority: 0.95 },
    { url: `${BASE}/demo`, lastModified: now, changeFrequency: "weekly", priority: 0.9 },
    { url: `${BASE}/reactivation-audit`, lastModified: now, changeFrequency: "weekly", priority: 0.9 },
    { url: `${BASE}/build-call`, lastModified: now, changeFrequency: "weekly", priority: 0.9 },
    { url: `${BASE}/signup`, lastModified: now, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE}/login`, lastModified: now, changeFrequency: "monthly", priority: 0.5 },
    { url: `${BASE}/docs/api`, lastModified: now, changeFrequency: "monthly", priority: 0.6 },
    { url: `${BASE}/industries`, lastModified: now, changeFrequency: "monthly", priority: 0.7 },
    ...INDUSTRIES.filter((i) => i.id !== "generic").map((i) => ({
      url: `${BASE}/industries/${i.id.replace(/_/g, "-")}`,
      lastModified: now,
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
    { url: `${BASE}/status`, lastModified: now, changeFrequency: "weekly", priority: 0.3 },
    { url: `${BASE}/privacy`, lastModified: now, changeFrequency: "yearly", priority: 0.3 },
    { url: `${BASE}/terms`, lastModified: now, changeFrequency: "yearly", priority: 0.3 },
    { url: `${BASE}/security`, lastModified: now, changeFrequency: "yearly", priority: 0.3 },
  ];
}

import type { Metadata } from "next";
import { MarketingNav } from "@/components/marketing/MarketingNav";
import { Footer } from "@/components/marketing/Footer";
import { DemoStage } from "@/components/demo/DemoStage";

export const metadata: Metadata = {
  title: "Watch the example",
  description: "A guided example of the AI appointment-setting team. No login, no live calls, no real customer data.",
};

export default function DemoPage() {
  return (
    <div className="min-h-screen bg-bg">
      <MarketingNav />
      <main>
        <DemoStage />
      </main>
      <Footer />
    </div>
  );
}

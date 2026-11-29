"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { DEMO_CALL, DEMO_STEPS } from "@/lib/demo/script";

const SPEEDS = [1, 1.5, 2] as const;

export function DemoStage() {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [line, setLine] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      setIndex((current) => (current >= DEMO_STEPS.length - 1 ? current : current + 1));
    }, 4200 / speed);
    return () => window.clearTimeout(timer);
  }, [playing, index, speed]);

  useEffect(() => {
    if (index !== 1 || !playing) return;
    const timers = DEMO_CALL.map((row, i) => window.setTimeout(() => setLine(i), (row.at * 1000) / speed));
    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = 0;
      void audio.play().catch(() => undefined);
    }
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [index, playing, speed]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = speed;
    if (!playing || index !== 1) audio.pause();
  }, [playing, speed, index]);

  const step = DEMO_STEPS[index];
  const show = (id: string) => DEMO_STEPS.findIndex((item) => item.id === id) <= index;

  function restart() {
    setPlaying(false);
    setIndex(0);
    setLine(0);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 pb-28 pt-8 sm:px-6">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-brand">Example workspace · not your data</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-fg sm:text-5xl">Watch Jess work a coaching list.</h1>
      <p className="mt-3 max-w-2xl text-base text-body">Northstar Coaching is invented. This walkthrough stays in the browser. It does not call, text, email, or fire an ad pixel.</p>

      <div className="mt-6 rounded-2xl border border-border bg-surface p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">{step.caption}</p>
        <p className="mt-1 text-lg text-fg" aria-live="polite">{step.narration}</p>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <section className="rounded-2xl border border-border bg-surface p-4" aria-label="Example inbox">
          <h2 className="text-sm font-semibold text-fg">Inbox · Northstar Coaching</h2>
          <ul className="mt-3 space-y-3">
            {show("lead") ? (
              <li className="rounded-xl bg-surface-2 p-3 text-sm">
                <p className="font-medium text-fg">Instagram lead · Example</p>
                <p className="text-body">Maya Chen, Northstar Coaching, about $48k a month. Left the offer workshop at minute 26.</p>
              </li>
            ) : null}
            {show("call") ? (
              <li className="rounded-xl border border-border p-3 text-sm">
                <p className="font-medium text-fg">Hear your AI setter · Hope · example only</p>
                <audio ref={audioRef} className="mt-2 w-full" controls preload="none" src="/api/voice/preview?line=4">
                  Transcript only. Voice preview is off until an ElevenLabs key is set.
                </audio>
                <ol className="mt-3 space-y-2">
                  {DEMO_CALL.slice(0, show("call") ? line + 1 : 0).map((row) => (
                    <li key={row.at} className="text-body"><span className="font-medium text-fg">{row.who}. </span>{row.text}</li>
                  ))}
                </ol>
              </li>
            ) : null}
            {show("inbox") ? (
              <>
                <li className="rounded-xl bg-brand-strong/10 p-3 text-sm text-fg">SMS · Jess: Here&apos;s the 15-minute link I mentioned. Example only.</li>
                <li className="rounded-xl bg-surface-2 p-3 text-sm text-body">Email · Same note, example.com address, not sent.</li>
                <li className="rounded-xl bg-surface-2 p-3 text-sm text-body">Instagram DM · Jess asks if Thursday still works.</li>
              </>
            ) : null}
          </ul>
        </section>

        <div className="space-y-4">
          <section className="rounded-2xl border border-border bg-surface p-4" aria-label="Example triage">
            <h2 className="text-sm font-semibold text-fg">Triage</h2>
            <p className="mt-2 text-sm text-body">Maya Chen <span className="font-semibold text-fg">{show("triage") ? "Hot · qualified" : "Waiting"}</span></p>
            <p className="text-sm text-muted">Sam Ellis, just looking · Cold · example</p>
          </section>
          <section className="rounded-2xl border border-border bg-surface p-4" aria-label="Example calendar">
            <h2 className="text-sm font-semibold text-fg">Calendar</h2>
            {show("booked") ? <p className="mt-2 text-sm text-body">Thursday 10:00 · build call · Maya · example</p> : <p className="mt-2 text-sm text-muted">No example booking yet.</p>}
            {show("noshow") ? <p className="mt-2 text-sm text-body">No-show. Jess offered Friday 9:30. Still example data.</p> : null}
          </section>
          <section className="rounded-2xl border border-border bg-surface p-4" aria-label="Example reactivation">
            <h2 className="text-sm font-semibold text-fg">Reactivation draft</h2>
            <p className="mt-2 text-sm text-body">{show("reactivation") ? "12 old example leads. 9 reachable. 1 opted out. Held until you approve. Not sent." : "Waiting for the draft."}</p>
          </section>
          <section className="rounded-2xl border border-border bg-surface p-4" aria-label="Example ad results">
            <h2 className="text-sm font-semibold text-fg">Example ad results</h2>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
              <div><dt className="text-muted">Cost / lead</dt><dd className="font-medium text-fg">{show("ads") ? "$42" : "—"}</dd></div>
              <div><dt className="text-muted">Cost / qualified</dt><dd className="font-medium text-fg">{show("ads") ? "$70" : "—"}</dd></div>
              <div><dt className="text-muted">Booked</dt><dd className="font-medium text-fg">{show("ads") ? "6" : "—"}</dd></div>
              <div><dt className="text-muted">Show rate</dt><dd className="font-medium text-fg">{show("ads") ? "67%" : "—"}</dd></div>
              <div className="col-span-2"><dt className="text-muted">Recovered</dt><dd className="font-medium text-fg">{show("ads") ? "$18,400 example" : "—"}</dd></div>
            </dl>
          </section>
        </div>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2">
          <button type="button" className="min-h-11 rounded-full bg-brand-strong px-4 text-sm font-semibold text-white" onClick={() => setPlaying((value) => !value)}>{playing ? "Pause" : "Start"}</button>
          <button type="button" className="min-h-11 rounded-full border border-border px-4 text-sm font-medium text-fg" onClick={restart}>Restart</button>
          {SPEEDS.map((value) => (
            <button key={value} type="button" className={`min-h-11 rounded-full px-3 text-sm ${speed === value ? "bg-fg text-surface" : "border border-border text-fg"}`} onClick={() => setSpeed(value)}>{value}×</button>
          ))}
          <Link href="/setter-demo" className="min-h-11 inline-flex items-center rounded-full px-3 text-sm font-semibold text-brand">Hear your AI setter call you</Link>
          <Link href="/build-call" className="min-h-11 inline-flex items-center rounded-full px-3 text-sm font-medium text-fg">Free 15-min build</Link>
          <Link href="/reactivation-audit" className="min-h-11 inline-flex items-center rounded-full px-3 text-sm font-medium text-fg">Free 100-lead test</Link>
        </div>
      </div>
    </div>
  );
}

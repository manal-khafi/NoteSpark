"use client";

import { useEffect, useId, useRef, useState } from "react";
import SiteIcon from "./SiteIcon";
import { fill } from "./messages";
import type { DemoSample, LandingMessages } from "./messages";

// The interactive demo. Prepared examples only: nothing is sent anywhere and no AI runs (the
// badge says so). Pick a sample, "Structure it", then tick the tasks. The sample notes are in
// the server-rendered HTML; the results appear in the browser.
type Phase = "raw" | "working" | "done";

const reducedMotion = () => {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
};

export default function MiniDemo({ m }: { m: LandingMessages["demo"] }) {
  const id = useId();
  const [sampleId, setSampleId] = useState<DemoSample["id"]>(m.samples[0].id);
  const [phase, setPhase] = useState<Phase>("raw");
  const [checked, setChecked] = useState<boolean[]>([]);
  const [announcement, setAnnouncement] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sample = m.samples.find((s) => s.id === sampleId) ?? m.samples[0];

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const choose = (next: DemoSample["id"]) => {
    if (timer.current) clearTimeout(timer.current);
    setSampleId(next);
    setPhase("raw");
    setChecked([]);
    setAnnouncement("");
  };

  const structure = () => {
    setPhase("working");
    setChecked(sample.tasks.map(() => false));
    const finish = () => {
      setPhase("done");
      setAnnouncement(fill(m.announce, { bullets: sample.bullets.length, takeaways: sample.takeaways.length, tasks: sample.tasks.length }));
    };
    if (reducedMotion()) finish();
    else timer.current = setTimeout(finish, 650);
  };

  const done = checked.filter(Boolean).length;
  const total = sample.tasks.length;

  return (
    <div className="lp-demo">
      <div className="lp-demo-input">
        <div className="lp-demo-head">
          <p className="lp-badge lp-badge-example">{m.badge}</p>
        </div>
        <div className="lp-segmented" role="group" aria-label={m.pickLabel}>
          {m.samples.map((s) => (
            <button key={s.id} type="button" aria-pressed={s.id === sampleId} onClick={() => choose(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="lp-paper">
          <p className="lp-paper-label">{m.rawLabel}</p>
          <h3 className="lp-paper-title">{sample.noteTitle}</h3>
          <p className={`lp-paper-raw ${phase === "done" ? "is-dim" : ""}`}>{sample.raw}</p>
        </div>
        <div className="lp-demo-actions">
          {phase === "done" ? (
            <button type="button" className="lp-button lp-button-outline" onClick={() => choose(sampleId)}>
              <SiteIcon name="replay" size={18} />
              {m.reset}
            </button>
          ) : (
            <button type="button" className="lp-button lp-button-spark" onClick={structure} disabled={phase === "working"} aria-describedby={`${id}-badge`}>
              <SiteIcon name="spark" size={18} className={phase === "working" ? "lp-spin" : undefined} />
              {phase === "working" ? m.structuring : m.structure}
            </button>
          )}
          <span id={`${id}-badge`} className="lp-sr-only">
            {m.badge}
          </span>
        </div>
      </div>

      <div className={`lp-demo-output is-${phase}`}>
        {phase === "done" ? (
          <>
            <section className="lp-out-group" style={{ animationDelay: "0s" }}>
              <h3>{m.bulletsLabel}</h3>
              <ul className="lp-out-bullets">
                {sample.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </section>
            <section className="lp-out-group" style={{ animationDelay: "0.12s" }}>
              <h3>{m.takeawaysLabel}</h3>
              <ul className="lp-out-takeaways">
                {sample.takeaways.map((t) => (
                  <li key={t}>
                    <SiteIcon name="spark" size={16} />
                    {t}
                  </li>
                ))}
              </ul>
            </section>
            <section className="lp-out-group" style={{ animationDelay: "0.24s" }}>
              <h3>{m.tasksLabel}</h3>
              <ul className="lp-out-tasks">
                {sample.tasks.map((task, i) => (
                  <li key={task.title}>
                    <label className={checked[i] ? "is-checked" : undefined}>
                      <input
                        type="checkbox"
                        checked={Boolean(checked[i])}
                        onChange={(e) => setChecked((all) => all.map((v, j) => (j === i ? e.target.checked : v)))}
                      />
                      <span className="lp-out-task-title">{task.title}</span>
                      <span className="lp-chip">{task.due}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="lp-progress" aria-hidden="true">
                <span style={{ inlineSize: `${total ? (done / total) * 100 : 0}%` }} />
              </div>
              <p className="lp-progress-text" aria-live="polite">
                {done === total && total > 0 ? m.allDone : fill(m.progress, { done, total })}
              </p>
            </section>
            <p className="lp-demo-note">{m.inApp}</p>
          </>
        ) : (
          <div className="lp-out-empty" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </div>
        )}
        <p className="lp-sr-only" aria-live="polite">
          {announcement}
        </p>
      </div>
    </div>
  );
}

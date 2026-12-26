"use client";

import { useState } from "react";
import SiteIcon from "./SiteIcon";
import type { LandingMessages } from "./messages";

// The hero's animated example: a messy note becomes bullets, a takeaway and tasks. Pure CSS
// (landing.css, .lp-pv-*), played once in under 5 seconds and then left in its final state.
// "Replay" remounts the card to play it again. With reduced motion there is no animation, only
// the final state, and no Replay button. Its text is in the server-rendered HTML.
export default function HeroPreview({ m }: { m: LandingMessages["hero"]["preview"] }) {
  const [run, setRun] = useState(0);
  return (
    <figure className="lp-pv" aria-label={m.label}>
      <div className="lp-pv-card" key={run}>
        <div className="lp-pv-head">
          <span className="lp-pv-icon">
            <SiteIcon name="note" size={18} />
          </span>
          <div>
            <p className="lp-pv-title">{m.noteTitle}</p>
            <p className="lp-pv-meta">{m.noteMeta}</p>
          </div>
          <span className="lp-badge">{m.example}</span>
        </div>
        <ul className="lp-pv-messy">
          {m.messy.map((line, i) => (
            <li key={line} style={{ animationDelay: `${i * 0.22}s` }}>
              {line}
            </li>
          ))}
        </ul>
        <p className="lp-pv-status" aria-hidden="true">
          <SiteIcon name="spark" size={16} />
          {m.structuring}
        </p>
        <div className="lp-pv-groups">
          <section className="lp-pv-group lp-pv-g1">
            <p className="lp-pv-label">{m.bulletsLabel}</p>
            <ul className="lp-pv-bullets">
              {m.bullets.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </section>
          <section className="lp-pv-group lp-pv-g2">
            <p className="lp-pv-label">{m.takeawaysLabel}</p>
            {m.takeaways.map((t) => (
              <p key={t} className="lp-pv-takeaway">
                <SiteIcon name="spark" size={15} />
                {t}
              </p>
            ))}
          </section>
          <section className="lp-pv-group lp-pv-g3">
            <p className="lp-pv-label">{m.tasksLabel}</p>
            <ul className="lp-pv-tasks">
              {m.tasks.map((t, i) => (
                <li key={t}>
                  <span className={`lp-pv-check lp-pv-check-${i + 1}`} aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="14" height="14">
                      <path d="m6 12.5 4 4 8-9" />
                    </svg>
                  </span>
                  <span className="lp-pv-task">{t}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
      <button type="button" className="lp-replay" onClick={() => setRun((n) => n + 1)}>
        <SiteIcon name="replay" size={16} />
        {m.replay}
      </button>
    </figure>
  );
}

import type { ReactNode } from "react";
import SiteIcon from "./SiteIcon";
import type { LandingMessages } from "./messages";

// Server-rendered mockups of the app's screens for the feature tabs. Built from HTML and CSS
// (no screenshots): sharp, translated and mirrored in Arabic. Sample content only, labeled as
// example data.
type F = LandingMessages["features"];

const initials = (name: string) => name.trim().charAt(0).toUpperCase();

function Frame({ example, children }: { example: string; children: ReactNode }) {
  return (
    <div className="lp-mock">
      <div className="lp-mock-bar" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <div className="lp-mock-body">{children}</div>
      <p className="lp-mock-example">{example}</p>
    </div>
  );
}

export function NotesPreview({ f }: { f: F }) {
  const n = f.notes;
  return (
    <Frame example={f.exampleData}>
      <div className="lp-mn-head">
        <span className="lp-pill lp-pill-type">{n.type}</span>
        <span className="lp-pill">{n.visibility}</span>
        <span className="lp-mn-date">{n.date}</span>
      </div>
      <p className="lp-mn-title">{n.title}</p>
      <p className="lp-mock-label">{n.bulletsLabel}</p>
      <ul className="lp-mn-bullets">
        {n.bullets.map((b) => (
          <li key={b}>{b}</li>
        ))}
      </ul>
      <p className="lp-mock-label">{n.takeawaysLabel}</p>
      {n.takeaways.map((t) => (
        <p key={t} className="lp-mn-takeaway">
          <SiteIcon name="spark" size={15} />
          {t}
        </p>
      ))}
      <div className="lp-mn-tags">
        {n.tags.map((tag, i) => (
          <span key={tag} className={`lp-tag lp-tag-${i}`}>
            {tag}
          </span>
        ))}
      </div>
    </Frame>
  );
}

export function TasksPreview({ f }: { f: F }) {
  const t = f.tasks;
  return (
    <Frame example={f.exampleData}>
      <p className="lp-mock-heading">{t.heading}</p>
      <ul className="lp-mt-list">
        {t.items.map((item, i) => (
          <li key={item.title} className={`is-${item.state}`}>
            <span className="lp-mt-box" aria-hidden="true">
              {item.state === "done" && (
                <svg viewBox="0 0 24 24" width="12" height="12">
                  <path d="m6 12.5 4 4 8-9" />
                </svg>
              )}
            </span>
            <span className="lp-mt-text">
              <span className="lp-mt-title">{item.title}</span>
              {i === 2 && <span className="lp-mt-from">{t.fromTakeaway}</span>}
            </span>
            <span className={`lp-chip lp-chip-${item.state}`}>
              {item.state === "later" ? item.due : `${t.states[item.state]} · ${item.due}`}
            </span>
          </li>
        ))}
      </ul>
    </Frame>
  );
}

const FIRST_DAY = 9; // a Monday in the mockup's month
export function CalendarPreview({ f }: { f: F }) {
  const c = f.calendar;
  const days = Array.from({ length: 14 }, (_, i) => FIRST_DAY + i);
  return (
    <Frame example={f.exampleData}>
      <div className="lp-mc-head">
        <p className="lp-mock-heading">{c.month}</p>
        <div className="lp-mc-views" aria-hidden="true">
          {c.views.map((v, i) => (
            <span key={v} className={i === 0 ? "is-on" : undefined}>
              {v}
            </span>
          ))}
        </div>
      </div>
      <div className="lp-mc-grid">
        {c.weekdays.map((d) => (
          <span key={d} className="lp-mc-wd">
            {d}
          </span>
        ))}
        {days.map((day) => (
          <div key={day} className={`lp-mc-day ${day === 12 ? "is-today" : ""}`}>
            <span className="lp-mc-num">{day}</span>
            {c.events
              .filter((e) => e.day === day)
              .map((e) => (
                <span key={e.label} className={`lp-mc-event is-${e.kind}`}>
                  {e.label}
                </span>
              ))}
          </div>
        ))}
      </div>
    </Frame>
  );
}

const BARS = [2, 1, 3, 0, 2, 4, 1, 2, 3, 1, 0, 2, 4, 3];
export function DashboardPreview({ f }: { f: F }) {
  const d = f.dashboard;
  return (
    <Frame example={f.exampleData}>
      <div className="lp-md-stats">
        {d.stats.map((s, i) => (
          <div key={s.label} className={`lp-md-stat lp-md-stat-${i}`}>
            <span className="lp-md-value">{s.value}</span>
            <span className="lp-md-label">{s.label}</span>
          </div>
        ))}
      </div>
      <p className="lp-mock-label">{d.chartLabel}</p>
      <div className="lp-md-chart" aria-hidden="true">
        {BARS.map((h, i) => (
          <span key={i} style={{ blockSize: `${12 + h * 14}px` }} />
        ))}
      </div>
      <p className="lp-mock-label">{d.recentLabel}</p>
      <ul className="lp-md-recent">
        {d.recent.map((r) => (
          <li key={r}>
            <SiteIcon name="note" size={15} />
            {r}
          </li>
        ))}
      </ul>
    </Frame>
  );
}

export function TeamPreview({ f }: { f: F }) {
  const t = f.team;
  return (
    <Frame example={f.exampleData}>
      <p className="lp-mock-heading">
        <SiteIcon name="users" size={17} />
        {t.workspace}
      </p>
      <div className="lp-mw-cols">
        <div>
          <p className="lp-mock-label">{t.membersLabel}</p>
          <ul className="lp-mw-members">
            {t.members.map((m, i) => (
              <li key={m.name}>
                <span className={`lp-avatar lp-avatar-${i}`} aria-hidden="true">
                  {initials(m.name)}
                </span>
                {m.name}
                <span className="lp-pill">{m.role}</span>
              </li>
            ))}
          </ul>
          <p className="lp-mock-label">{t.teamsLabel}</p>
          <ul className="lp-mw-teams">
            {t.teams.map((team) => (
              <li key={team.name}>
                <strong>{team.name}</strong>
                <span>{team.detail}</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="lp-mock-label">{t.invitationLabel}</p>
          <p className="lp-mw-invite">
            <SiteIcon name="mail" size={15} />
            <span dir="auto">{t.invitation}</span>
          </p>
          <p className="lp-mock-label">{t.activityLabel}</p>
          <ul className="lp-mw-activity">
            {t.activity.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
      </div>
    </Frame>
  );
}

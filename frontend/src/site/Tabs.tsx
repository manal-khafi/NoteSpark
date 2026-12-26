"use client";

import { useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";

// Accessible tabs (WAI-ARIA tabs pattern, automatic activation): arrow keys move between tabs
// (mirrored in right-to-left pages), Home and End jump to the ends. The panels are rendered on
// the server; without JavaScript the tab bar is hidden and every panel is shown, one after the
// other (landing.css: the "js" class on <html> is set by the head script).
export default function Tabs({
  label,
  tabs,
  panels,
  className,
}: {
  label: string;
  tabs: { id: string; label: string; icon?: ReactNode }[];
  panels: ReactNode[];
  className?: string;
}) {
  const base = useId();
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const focus = (index: number) => {
    const next = (index + tabs.length) % tabs.length;
    setActive(next);
    refs.current[next]?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const back = rtl ? "ArrowRight" : "ArrowLeft";
    if (event.key === forward) focus(active + 1);
    else if (event.key === back) focus(active - 1);
    else if (event.key === "Home") focus(0);
    else if (event.key === "End") focus(tabs.length - 1);
    else return;
    event.preventDefault();
  };

  return (
    <div className={`lp-tabs ${className ?? ""}`}>
      <div className="lp-tablist" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {tabs.map((tab, i) => (
          <button
            key={tab.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-tab-${tab.id}`}
            aria-selected={i === active}
            aria-controls={`${base}-panel-${tab.id}`}
            tabIndex={i === active ? 0 : -1}
            onClick={() => setActive(i)}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        ))}
      </div>
      {panels.map((panel, i) => (
        <div
          key={tabs[i].id}
          role="tabpanel"
          id={`${base}-panel-${tabs[i].id}`}
          aria-labelledby={`${base}-tab-${tabs[i].id}`}
          data-active={i === active}
          tabIndex={0}
          className="lp-tabpanel"
        >
          {panel}
        </div>
      ))}
    </div>
  );
}

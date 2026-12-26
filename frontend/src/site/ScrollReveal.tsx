"use client";

import { useEffect } from "react";

// Subtle fade-up of [data-reveal] sections as they scroll into view. It only hides what is
// still below the fold when it starts, so nothing visible ever disappears, and nothing is hidden
// if this script doesn't run. With reduced motion, it does nothing.
export default function ScrollReveal() {
  useEffect(() => {
    let reduced = false;
    try {
      reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      /* Treated as no preference. */
    }
    const elements = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]"));
    if (reduced || !("IntersectionObserver" in window)) {
      elements.forEach((el) => el.classList.add("lp-revealed"));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.remove("lp-pending");
          entry.target.classList.add("lp-revealed");
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    );
    for (const el of elements) {
      if (el.getBoundingClientRect().top > window.innerHeight * 0.9) {
        el.classList.add("lp-pending");
        observer.observe(el);
      } else {
        el.classList.add("lp-revealed");
      }
    }
    return () => observer.disconnect();
  }, []);
  return null;
}

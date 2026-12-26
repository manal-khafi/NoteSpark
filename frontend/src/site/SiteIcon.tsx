import type { FeatureIcon } from "./messages";

// The app's own icon shapes (src/App.tsx Icon), drawn inline so the landing pages download no
// image. Decorative: the text next to each icon says what it means.
export type IconName = FeatureIcon | "arrow" | "replay" | "mail" | "clock" | "plus";

const paths: Record<IconName, string[]> = {
  note: ["M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z", "M14 3v6h6M8 13h8M8 17h5"],
  spark: ["m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z", "m20 2 .5 1.5L22 4l-1.5.5L20 6l-.5-1.5L18 4l1.5-.5Z"],
  check: ["M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5Z", "m7.5 12 3 3 6-6"],
  calendar: ["M6 5h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Z", "M7 3v4M17 3v4M3 11h18M8 15h1m6 0h1m-8 3h1"],
  tag: ["m20 13-7 7a2 2 0 0 1-3 0l-7-7V3h10l7 7a2 2 0 0 1 0 3Z", "M7.5 6.5a1 1 0 1 0 0 2a1 1 0 1 0 0-2"],
  users: ["M9 5a3 3 0 1 0 0 6a3 3 0 1 0 0-6", "M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 4v2"],
  globe: ["M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18", "M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3Z"],
  arrow: ["M4 12h16m-6-6 6 6-6 6"],
  chart: ["M3 20h18", "M6 20v-6M11 20V6M16 20v-9M21 20v-4"],
  replay: ["M3 12a9 9 0 1 0 2.6-6.4L3 8", "M3 3v5h5"],
  mail: ["M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z", "m3 7 9 6 9-6"],
  clock: ["M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18", "M12 7v5l3 2"],
  plus: ["M12 5v14M5 12h14"],
};

export default function SiteIcon({ name, size = 24, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

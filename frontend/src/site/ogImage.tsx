import { ImageResponse } from "next/og";

// The preview image for links to the landing pages (Open Graph and Twitter/X): the brand and the
// app's "note -> spark -> done" graphic. No words besides the name, so one image fits all three
// languages and needs no Arabic font.
export const OG_SIZE = { width: 1200, height: 630 };

const icon = (paths: string[], color: string, size: number) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
    {paths.map((d) => (
      <path key={d} d={d} />
    ))}
  </svg>
);
const NOTE = ["M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z", "M14 3v6h6M8 13h8M8 17h5"];
const SPARK = ["m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z", "m20 2 .5 1.5L22 4l-1.5.5L20 6l-.5-1.5L18 4l1.5-.5Z"];
const CHECK = ["M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5Z", "m7.5 12 3 3 6-6"];
const ARROW = ["M4 12h16m-6-6 6 6-6 6"];

export function renderOgImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", background: "#023047", color: "white" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 24, fontSize: 104, fontWeight: 700, letterSpacing: -4 }}>
          {icon(SPARK, "#ffb703", 110)}
          <div style={{ display: "flex" }}>
            <span>NoteSpark</span>
            <span style={{ color: "#ffb703" }}>.</span>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 40, marginTop: 70 }}>
          {icon(NOTE, "#ffb703", 96)}
          {icon(ARROW, "#417084", 60)}
          {icon(SPARK, "#fb8500", 96)}
          {icon(ARROW, "#417084", 60)}
          {icon(CHECK, "#ffb703", 96)}
        </div>
      </div>
    ),
    OG_SIZE,
  );
}

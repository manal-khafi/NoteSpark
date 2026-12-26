import { LANGS } from "../../../site/seo";
import { renderOgImage } from "../../../site/ogImage";

export const alt = "NoteSpark";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export function generateStaticParams() {
  return LANGS.map((lang) => ({ lang }));
}

export default function TwitterImage() {
  return renderOgImage();
}

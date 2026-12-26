import { LANDING_MESSAGES } from "./messages.ts";
import { LANGS, siteUrl } from "./seo.ts";
import type { Lang } from "./seo.ts";

// schema.org data (JSON-LD) for the landing pages. Only facts already on the page: no ratings,
// prices or company details (address, founder, contact). Both entities keep one @id across the
// three languages; only the texts follow the page's language.
export function structuredData(lang: Lang, base: string = siteUrl()) {
  const m = LANDING_MESSAGES[lang];
  const organizationId = `${base}/#organization`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": organizationId,
        name: "NoteSpark",
        url: `${base}/`,
        logo: `${base}/icon.png`,
      },
      {
        "@type": "WebApplication",
        "@id": `${base}/#app`,
        name: "NoteSpark",
        url: `${base}/`,
        description: m.description,
        applicationCategory: "ProductivityApplication",
        operatingSystem: "Web",
        inLanguage: [...LANGS],
        featureList: m.features.tabs.flatMap((tab) => tab.points),
        publisher: { "@id": organizationId },
      },
    ],
  };
}

// "<" is escaped so no text can close the script element.
export const structuredDataJson = (lang: Lang): string => JSON.stringify(structuredData(lang)).replace(/</g, "\\u003c");

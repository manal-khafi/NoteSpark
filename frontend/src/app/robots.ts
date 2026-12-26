import type { MetadataRoute } from "next";
import { siteUrl } from "../site/seo";

// Crawlers may read everything except the API. The app, account and email-link pages are not
// blocked here on purpose: they answer with noindex (metadata and X-Robots-Tag), which a crawler
// can only see if it may fetch them.
export default function robots(): MetadataRoute.Robots {
  const base = siteUrl();
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}

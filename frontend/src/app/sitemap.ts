import type { MetadataRoute } from "next";
import { siteUrl, sitemapEntries } from "../site/seo";

// The public pages only: the three landing pages, each with its language versions.
export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapEntries(siteUrl());
}

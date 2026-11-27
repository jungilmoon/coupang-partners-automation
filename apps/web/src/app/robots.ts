import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // Outbound links and the admin are not content.
      disallow: ["/go/", "/admin", "/search"],
    },
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}

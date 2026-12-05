import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://assay.matherly.net";

  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/dashboard", "/jobs", "/profile", "/settings", "/admin"],
      },
    ],
    // The docs site at /docs publishes its own sitemap.
    sitemap: [`${baseUrl}/sitemap.xml`, `${baseUrl}/docs/sitemap-index.xml`],
  };
}

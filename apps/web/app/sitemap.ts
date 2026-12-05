import type { MetadataRoute } from "next";

// The app's sitemap lists its public entry point. The docs pages are in the docs site's
// own sitemap, which robots.txt names.
export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://assay.matherly.net";

  return [
    {
      url: `${baseUrl}/login`,
      lastModified: new Date(),
      changeFrequency: "monthly",
      priority: 0.8,
    },
  ];
}

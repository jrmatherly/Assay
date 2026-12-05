// The legal and marketing pages live on the docs site, served at /docs on this origin.
// Each target ends in a slash, the docs site's canonical URL.
export const DOCS_REDIRECTS = ["pricing", "privacy", "terms", "about", "contact"].map((page) => ({
  source: `/${page}`,
  destination: `/docs/${page}/`,
  permanent: false as const,
}));

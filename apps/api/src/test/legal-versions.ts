/** The website's /legal/versions.json as its build writes it, with these versions of the terms and the privacy notice. */
export const published = (versions: { terms: string; privacy: string }) => ({
  ...Object.fromEntries(
    Object.entries(versions).map(([kind, version]) => [
      kind,
      {
        version,
        hash: "0123456789abcdef",
        language: "en",
        url: `https://kumpa.fi/legal/${kind}/#${kind}-${version}`,
        dated: "2099-01-01",
      },
    ]),
  ),
  special_category: {
    version: "2026-11-1",
    hash: "a8e3b255c654d9b5",
    language: "en",
    url: "https://kumpa.fi/legal/privacy/#special_category-2026-11-1",
    dated: "2026-11-16",
  },
});

/** A website that answers with this, and nothing over the network. */
export const siteAnswering =
  (body: unknown, status = 200): typeof fetch =>
  async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

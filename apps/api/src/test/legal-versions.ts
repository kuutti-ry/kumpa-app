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
    version: "2027-01-1",
    hash: "cef36e14072e43f5",
    language: "en",
    url: "https://kumpa.fi/legal/privacy/#special_category-2027-01-1",
    dated: "2027-01-01",
  },
});

/** A website that answers with this, and nothing over the network. */
export const siteAnswering =
  (body: unknown, status = 200): typeof fetch =>
  async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

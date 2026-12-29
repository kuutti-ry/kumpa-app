import { createHash } from "node:crypto";
import { z } from "zod";
import {
  isLegalTextKind,
  LEGAL_PAGES,
  LEGAL_VERSION,
  LEGAL_VERSIONS_URL,
  legalPageUrl,
  legalSitePage,
} from "../../src/legal.ts";

/**
 * What the site publishes of the legal texts, against what this repository
 * relies on (#208, #911, ADR-010 §4, §26). The sensitive answers' consent is
 * worded in both under one version, which each pins to its own copy by a
 * fingerprint. The terms and the privacy notice are the site's alone: the API
 * reads their versions out of the same document, so they have to be there.
 */

/**
 * What the app reads of the site's document: per kind, the version, the
 * address of its text, and the fingerprint of the text with its language.
 * The day is the site's alone.
 */
const Published = z.record(
  z.string(),
  z.object({
    version: z.string().min(1),
    hash: z.string().regex(/^[0-9a-f]{16}$/),
    language: z.string().min(1),
    url: z.string().min(1),
  }),
);
export type Published = z.infer<typeof Published>;

/** Throws, saying what is wrong, when the document is not what the site's build writes. */
export function parsePublished(text: string): Published {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("is not JSON");
  }
  const parsed = Published.safeParse(json);
  if (!parsed.success) {
    throw new Error(
      `is not a versions document: ${parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "(the document)"}: ${issue.message}`)
        .join("; ")}`,
    );
  }
  return parsed.data;
}

/** The app's texts by language, key by key: the generated catalogues the legal texts are written in. */
export type LegalTexts = Readonly<Record<string, Readonly<Record<string, string>>>>;

/**
 * The site's fingerprint of a consent's wording (`pinnedText` and
 * `fingerprint` in kumpa-app-site src/lib/consent.ts): the first 16 hex
 * digits of the SHA-256 of `# <heading>`, a blank line and the body, with LF
 * line ends and no blank edges. Not CONSENT_TEXT_HASHES, which hashes the
 * keys too: the two values are not comparable.
 */
export function siteFingerprint(title: string, body: string): string {
  const normal = (text: string) => text.replace(/\r\n?/g, "\n").trim();
  return createHash("sha256")
    .update(`# ${normal(title)}\n\n${normal(body)}`, "utf8")
    .digest("hex")
    .slice(0, 16);
}

const TRIES = 3;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The site's document as it is deployed. A network failure or a 5xx is tried
 * three times, five and then ten seconds apart, so a blip at the host does
 * not fail every pull request; any other answer but a 2xx fails at once, and
 * so does the third failure: a missing or unreadable file is never a pass.
 */
export async function fetchPublished(
  fetchImpl: typeof fetch = fetch,
  url: string = LEGAL_VERSIONS_URL,
  pause: (ms: number) => Promise<void> = wait,
): Promise<Published> {
  let response: Response | undefined;
  for (let attempt = 1; response === undefined; attempt++) {
    try {
      const answer = await fetchImpl(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(20_000),
      });
      if (answer.status < 500 || attempt >= TRIES) response = answer;
    } catch (error) {
      if (attempt >= TRIES) throw error;
    }
    if (response === undefined) await pause(attempt * 5_000);
  }
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  try {
    return parsePublished(await response.text());
  } catch (error) {
    throw new Error(`${url} ${(error as Error).message}`);
  }
}

/**
 * What the API reads of the document while it runs (`readLegalVersions`): a
 * version of the terms and of the privacy notice, named as one in force is, each
 * read on the page the app's link leads to. Without one nobody could be asked
 * for a new text.
 */
function problemsOfTheSitesTexts(published: Published): string[] {
  return LEGAL_PAGES.flatMap((page) => {
    const site = published[page];
    if (!site) return [`${page}: the site publishes no version of it, which the API reads there`];
    const problems: string[] = [];
    if (!LEGAL_VERSION.test(site.version)) {
      problems.push(
        `${page}: the site's version "${site.version}" is no version in force, such as 2026-12-3, and the API reads past it`,
      );
    }
    if (site.url.split("#")[0] !== legalSitePage(page)) {
      problems.push(
        `${page}: the app links to ${legalSitePage(page)}, the site publishes the text at ${site.url}`,
      );
    }
    return problems;
  });
}

/**
 * The versions this app is built with against the site's, kind by kind: the
 * same version, the app's link to it (`legalPageUrl`) the address the site
 * publishes, and for the sensitive answers, whose text on the site is this
 * app's legal.<kind>.title and summary, the same fingerprint in the language
 * the site says counts, so the two copies cannot part under one version. A
 * language the app has no such text in is a problem too, never a pass. The
 * site leads, since its text is the one that binds: a new version
 * is published there first, and this fails until the app carries it too.
 */
export function legalVersionProblems(
  app: Readonly<Record<string, string>>,
  published: Published,
  texts: LegalTexts,
): string[] {
  const problems = problemsOfTheSitesTexts(published);
  for (const [kind, version] of Object.entries(app)) {
    const site = published[kind];
    if (!site) {
      problems.push(`${kind}: the site publishes no version of it (the app carries ${version})`);
    } else if (site.version !== version) {
      problems.push(
        `${kind}: the app carries ${version}, the site publishes ${site.version} (${site.url}). ` +
          `The site's text leads: a new version lands there first, and the app follows with the same ` +
          `consent_version and wording on legal.${kind}.*, and the golden row ` +
          `of src/consent.test.ts`,
      );
    } else if (!isLegalTextKind(kind)) {
      problems.push(`${kind}: the app has no page for it to link to (src/legal.ts)`);
    } else {
      if (legalPageUrl(kind, version) !== site.url) {
        problems.push(
          `${kind}: the app links to ${legalPageUrl(kind, version)}, the site publishes the text at ${site.url}`,
        );
      }
      const title = texts[site.language]?.[`legal.${kind}.title`];
      const summary = texts[site.language]?.[`legal.${kind}.summary`];
      if (typeof title !== "string" || typeof summary !== "string") {
        problems.push(
          `${kind}: the site's text of ${version} is in "${site.language}" (${site.hash}), and this ` +
            `app has no legal.${kind}.title and summary in that language. The site carries this ` +
            `wording as the app has it: one version, one text`,
        );
      } else if (siteFingerprint(title, summary) !== site.hash) {
        problems.push(
          `${kind}: the site's text of ${version} (${site.language}, ${site.hash}) is not this app's ` +
            `legal.${kind}.title and summary in that language (${siteFingerprint(title, summary)}). ` +
            `The site carries this wording as the app has it, so one of the two changed without ` +
            `the other: one version, one text`,
        );
      }
    }
  }
  for (const kind of Object.keys(published)) {
    if (!Object.hasOwn(app, kind) && !(LEGAL_PAGES as readonly string[]).includes(kind)) {
      problems.push(`${kind}: the site publishes a version of a kind the app does not know`);
    }
  }
  return problems;
}

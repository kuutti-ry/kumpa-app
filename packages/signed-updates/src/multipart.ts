/**
 * The one shape a phone takes a signature in from a plain file: a multipart
 * body whose manifest part carries the signature in its own headers (Expo
 * Updates protocol 1). Written once at signing and served as it is.
 */
export type Part = { name: string; type: string; headers?: Record<string, string>; body: string };

const BOUNDARY = "kumpa-update";

/** The Content-Type the stored file needs, or no phone finds the parts. */
export const MULTIPART_TYPE = `multipart/mixed; boundary=${BOUNDARY}`;

export function writeMultipart(parts: Part[]): Buffer {
  const lines: string[] = [];
  for (const { name, type, headers = {}, body } of parts) {
    // A body that held the boundary on a line of its own would end its part
    // early. JSON writes a line break as \n, and a PEM has none of these words.
    if (body.includes(`--${BOUNDARY}`)) throw new Error(`the part ${name} holds the boundary`);
    lines.push(`--${BOUNDARY}`, `content-disposition: form-data; name="${name}"`);
    lines.push(`content-type: ${type}`);
    // iOS looks for expo-signature by exactly this name, in lower case.
    for (const [key, value] of Object.entries(headers)) lines.push(`${key}: ${value}`);
    lines.push("", body);
  }
  lines.push(`--${BOUNDARY}--`, "");
  return Buffer.from(lines.join("\r\n"), "utf8");
}

/** The parts by name. What a phone would not read is an error here. */
export function readMultipart(body: Buffer, contentType: string): Map<string, Part> {
  if (contentType !== MULTIPART_TYPE) {
    throw new Error(`the content type is "${contentType}", not "${MULTIPART_TYPE}"`);
  }
  const text = body.toString("utf8");
  const pieces = `\r\n${text}`.split(`\r\n--${BOUNDARY}`);
  if (pieces.length < 3 || pieces[0] !== "" || pieces.at(-1) !== "--\r\n") {
    throw new Error("the multipart body does not begin and end with its boundary");
  }
  const parts = new Map<string, Part>();
  for (const piece of pieces.slice(1, -1)) {
    const end = piece.indexOf("\r\n\r\n");
    if (!piece.startsWith("\r\n") || end < 0) throw new Error("a part has no headers");
    const headers: Record<string, string> = {};
    for (const line of piece.slice(2, end).split("\r\n")) {
      const colon = line.indexOf(":");
      headers[line.slice(0, colon)] = line.slice(colon + 1).trim();
    }
    const { "content-disposition": disposition = "", "content-type": type = "", ...rest } = headers;
    const name = /^form-data; name="([a-z_]+)"$/.exec(disposition)?.[1];
    if (!name || parts.has(name)) throw new Error("a part has no name of its own");
    parts.set(name, { name, type, headers: rest, body: piece.slice(end + 4) });
  }
  return parts;
}

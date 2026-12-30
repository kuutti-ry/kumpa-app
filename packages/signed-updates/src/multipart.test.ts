import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MULTIPART_TYPE, type Part, readMultipart, writeMultipart } from "./multipart.ts";

const text = (lines: string[]) => Buffer.from(lines.join("\r\n"));

describe("the multipart file", () => {
  // The contract with expo-updates 57's readers: \r\n throughout, the part's
  // name in its disposition, and the signature's header in lower case, which
  // is the one spelling iOS finds.
  it("is, byte for byte, what both phones read", () => {
    const file = writeMultipart([
      {
        name: "manifest",
        type: "application/json",
        headers: { "expo-signature": 'sig="x"' },
        body: "{}",
      },
      { name: "certificate_chain", type: "application/x-pem-file", body: "PEM\n" },
    ]);
    expect(file.toString()).toBe(
      [
        "--kumpa-update",
        'content-disposition: form-data; name="manifest"',
        "content-type: application/json",
        'expo-signature: sig="x"',
        "",
        "{}",
        "--kumpa-update",
        'content-disposition: form-data; name="certificate_chain"',
        "content-type: application/x-pem-file",
        "",
        "PEM\n",
        "--kumpa-update--",
        "",
      ].join("\r\n"),
    );
    expect(MULTIPART_TYPE).toBe("multipart/mixed; boundary=kumpa-update");
  });

  it("gives back every body it was given, unchanged", async () => {
    const body = fc.string({ unit: "binary" }).filter((it) => !it.includes("--kumpa-update"));
    await fc.assert(
      fc.property(fc.array(body, { minLength: 1, maxLength: 4 }), (bodies) => {
        const parts = bodies.map(
          (each, n): Part => ({
            name: "abcd"[n] as string,
            type: "text/plain",
            headers: { "x-n": String(n) },
            body: each,
          }),
        );
        const read = readMultipart(writeMultipart(parts), MULTIPART_TYPE);
        expect([...read.values()]).toEqual(parts);
      }),
    );
  });

  it("refuses to write a body that would end its own part", () => {
    const parts = [{ name: "manifest", type: "text/plain", body: "a\r\n--kumpa-update--" }];
    expect(() => writeMultipart(parts)).toThrow("holds the boundary");
  });

  const good = ["--kumpa-update", 'content-disposition: form-data; name="a"', "", "x"];
  const end = ["--kumpa-update--", ""];
  it.each([
    ["nothing", [""], "begin and end"],
    ["a page of somebody else's", ["<html>", "</html>"], "begin and end"],
    ["a file cut short", good, "begin and end"],
    ["a file with something before it", ["hello", ...good, ...end], "begin and end"],
    ["a file with no parts", end, "begin and end"],
    ["a part without headers", ["--kumpa-update", "x", ...end], "has no headers"],
    [
      "a line that runs on from the boundary",
      ["--kumpa-update-more", "", "x", ...end],
      "no headers",
    ],
    ["a part without a name", ["--kumpa-update", "x-a: 1", "", "x", ...end], "no name of its own"],
    ["two parts of one name", [...good, ...good, ...end], "no name of its own"],
  ])("refuses to read %s", (_what, lines, why) => {
    expect(() => readMultipart(text(lines), MULTIPART_TYPE)).toThrow(why);
  });

  it.each(["", "text/html", "multipart/mixed", "multipart/mixed; boundary=another"])(
    "refuses the content type %j",
    (type) => {
      expect(() => readMultipart(text([...good, ...end]), type)).toThrow("the content type is");
    },
  );
});

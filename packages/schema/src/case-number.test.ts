import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { CaseNumber, caseNumberOf, readCaseNumber } from "./case-number.ts";

// The number a sanction's person quotes (#929): from the sanction's id, in one
// exact shape, and read back however it was typed or pasted.

const ID = "7f3a91c2-0b1d-4e8f-9a6b-1c2d3e4f5a6b";

describe("a case number", () => {
  it("is the start of the sanction's id, in two groups of four", () => {
    expect(caseNumberOf(ID)).toBe("K-7F3A-91C2");
  });

  it("is read back from every id it is made from, whatever its case and hyphens", () => {
    fc.assert(
      fc.property(fc.uuid(), fc.boolean(), fc.boolean(), (id, lower, bare) => {
        const number = caseNumberOf(id);
        expect(CaseNumber.parse(number)).toBe(number);
        const cased = lower ? number.toLowerCase() : number;
        expect(readCaseNumber(bare ? cased.replaceAll("-", "") : cased)).toBe(number);
      }),
      { seed: 929 },
    );
  });

  it.each([
    ["spaces for hyphens", "k 7f3a 91c2"],
    ["the long hyphens a mail app writes", "K–7F3A—91C2"],
    ["the English line as copied, with a full stop", "Case number: K-7F3A-91C2."],
    ["the Finnish line", "Tapausnumero: K-7F3A-91C2"],
    ["the Swedish line", "Ärendenummer: K-7F3A-91C2"],
    ["an address's fragment", "#K-7F3A-91C2"],
    ["white space around it", "\n\tK-7F3A-91C2 "],
  ])("is read with %s", (_, typed) => {
    expect(readCaseNumber(typed)).toBe("K-7F3A-91C2");
  });

  it("takes O, I and L for the digits they look like", () => {
    expect(readCaseNumber("K-OA1b-IL0c")).toBe("K-0A1B-110C");
  });

  it.each([
    ["nothing", ""],
    ["a name", "Aino"],
    ["the K alone", "K-"],
    ["the eight characters without the K, as the panel shortens an id", "7f3a91c2"],
    ["a character too few", "K-7F3A-91C"],
    ["a character too many", "K-7F3A-91C2A"],
    ["a letter past F", "K-7G3A-91C2"],
    ["a letter outside ASCII", "K-7Ä3A-91C2"],
    ["another letter first", "C-7F3A-91C2"],
    ["words around it", "my number is K-7F3A-91C2"],
    ["a whole id", ID],
  ])("is not %s", (_, typed) => {
    expect(readCaseNumber(typed)).toBeNull();
  });

  it.each(["k-7f3a-91c2", "K7F3A91C2", "K-7F3A-91C2 ", "K-7F3A-91C2\n", "K-7F3A-91CG", "", null])(
    "has one shape in an answer and in a link, and %j is not it",
    (value) => {
      expect(CaseNumber.safeParse(value).success).toBe(false);
    },
  );
});

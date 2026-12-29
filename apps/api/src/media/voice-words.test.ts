import { describe, expect, it } from "vitest";
import { saysContact, saysListedWord } from "./voice-words.ts";

// What sends a voice answer to a person's ear (ADR-086 §3): never a refusal.

describe("a way to be reached, said aloud", () => {
  it.each([
    ["digits", "my number is 040 123 4567"],
    ["an address", "write to aino at example.com, aino@example.com"],
    ["a service by its name", "find me on instagram"],
    ["English numbers", "zero four zero one two three"],
    ["Finnish numbers as they are written", "nolla neljä nolla yksi kaksi kolme"],
    ["Finnish numbers as they are said", "nolla neljä nolla yks kaks"],
    ["Finnish tens", "nolla neljäkymmentä kaksikymmentäkolme viisikymmentä kuusi"],
    ["Swedish numbers", "noll fyra noll ett två tre"],
    ["Swedish tens", "noll fyrtio tjugotre femtio sex"],
    ["English tens", "zero forty twenty three fifty six"],
    ["an address spelled in Finnish", "aino miukumauku esimerkki"],
    ["the at sign's own name", "aino ät-merkki esimerkki"],
    ["a Finnish domain", "aino piste fi"],
    ["an address spelled in Swedish", "aino snabel-a exempel"],
  ])("%s", (_, said) => {
    expect(saysContact(said)).toBe(true);
  });

  it.each([
    ["nothing", ""],
    ["a plain answer", "Poltan letut joka sunnuntai"],
    ["four numbers in a row", "one two three four and I am out of breath"],
    ["numbers with words between", "two cats, one dog, three plants, four bikes, five books"],
    ["a year said in Finnish", "vuonna kaksituhatta kaksikymmentä"],
    ["a word that begins as a spelled one", "miukumaukuva kissa"],
  ])("not %s", (_, said) => {
    expect(saysContact(said)).toBe(false);
  });
});

describe("a word a moderator listens for", () => {
  it.each([
    ["Finnish, inflected", "sellaisia huorasteluja"],
    ["Swedish", "vilken jävla hora"],
    ["English", "what a cunt"],
    ["a threat", "minä tapan sinut"],
    ["in capitals", "WHORE"],
    ["at the very end", "kuk"],
  ])("%s", (_, said) => {
    expect(saysListedWord(said)).toBe(true);
  });

  it.each([
    ["nothing", ""],
    ["a flower", "kukka on kaunis ja kukkia on monta"],
    ["the Swedish end", "det är slut nu"],
    ["a habit", "minulla on tapana nauraa"],
    ["a crisp bun", "rapea sämpylä"],
    ["a cocktail", "a cocktail with Dickens"],
    ["ordinary swearing", "voi perkele, fan också, oh shit"],
    ["a listed word inside another", "shorans"],
  ])("not %s", (_, said) => {
    expect(saysListedWord(said)).toBe(false);
  });
});

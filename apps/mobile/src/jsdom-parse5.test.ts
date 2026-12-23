/**
 * @jest-environment jsdom
 */

// pnpm-workspace.yaml overrides the parse5 7 under jsdom 20 across a major, to
// 8.1.1 (GHSA-wp8c-jm64-5g84). jsdom 20 comes with jest-environment-jsdom,
// which jest-expo lists for its web preset; the app's tests run under React
// Native's environment, so this file, which asks for jsdom by name, is the one
// place that pairing runs. jsdom calls four things of parse5, each with its own
// tree adapter, and each has a line below. Goes with the override.
describe("jsdom 20 reads and writes markup through the parse5 the override gives it", () => {
  it("parses a whole document (parse)", () => {
    const parsed = new DOMParser().parseFromString(
      "<!doctype html><title>Kumpa</title><p class=a>Hei &amp; moi<p>toinen",
      "text/html",
    );

    expect(parsed.title).toBe("Kumpa");
    expect(parsed.querySelectorAll("p")).toHaveLength(2);
    expect(parsed.querySelector("p.a")?.textContent).toBe("Hei & moi");
  });

  it("parses a fragment into an element (parseFragment)", () => {
    const list = document.createElement("ul");
    list.innerHTML = "<li>yksi<li>kaksi</li><template><b>kolme</b></template>";

    expect(Array.from(list.children, (child) => child.localName)).toEqual(["li", "li", "template"]);
    expect(list.querySelector("template")?.content.querySelector("b")?.textContent).toBe("kolme");
  });

  it("writes an element's content back (serialize)", () => {
    const box = document.createElement("div");
    box.innerHTML = '<p title="a&quot;b">x &lt; y</p><br><!-- note -->';

    expect(box.innerHTML).toBe('<p title="a&quot;b">x &lt; y</p><br><!-- note -->');
  });

  it("writes an element with its own tag (serializeOuter)", () => {
    const parsed = new DOMParser().parseFromString("<title>t</title><p>x", "text/html");

    expect(parsed.documentElement.outerHTML).toBe(
      "<html><head><title>t</title></head><body><p>x</p></body></html>",
    );
  });

  // The advisory's input: two low surrogates in a row, which parse5 before
  // 8.1.1 read as a pair and threw a RangeError over, out of every entry point.
  it("takes two low surrogates in a row without throwing (GHSA-wp8c-jm64-5g84)", () => {
    const box = document.createElement("div");

    expect(() => {
      box.innerHTML = "<p>\udc00\udc00</p>";
    }).not.toThrow();
    expect(box.querySelector("p")).not.toBeNull();
    expect(() => new DOMParser().parseFromString("<p>\udc00\udc00", "text/html")).not.toThrow();
  });
});

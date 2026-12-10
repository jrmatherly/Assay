import { previewText, textBlocks } from "../text-blocks";

describe("textBlocks", () => {
  // The stored recommendation of a real evaluation (production, 2026-12-09), shortened.
  it("splits paragraphs and a dash list", () => {
    const text =
      "Apply. This is one of the closer matches.\n\nThe main risks are:\n- the jump to Principal IC;\n- an AWS and Rails stack;\n- missing impact numbers.\n\nTailor the resume first.";
    expect(textBlocks(text)).toEqual([
      { type: "paragraph", text: "Apply. This is one of the closer matches." },
      { type: "paragraph", text: "The main risks are:" },
      { type: "list", items: ["the jump to Principal IC;", "an AWS and Rails stack;", "missing impact numbers."] },
      { type: "paragraph", text: "Tailor the resume first." },
    ]);
  });

  it("joins wrapped lines of one paragraph", () => {
    expect(textBlocks("one\ntwo\r\nthree")).toEqual([{ type: "paragraph", text: "one two three" }]);
  });

  it("reads * and • bullets and keeps a hyphen inside words", () => {
    expect(textBlocks("* hands-on design\n• well-funded")).toEqual([
      { type: "list", items: ["hands-on design", "well-funded"] },
    ]);
  });

  it("keeps an inline dash in a sentence", () => {
    expect(textBlocks("Remote - US only")).toEqual([{ type: "paragraph", text: "Remote - US only" }]);
  });

  it("returns nothing for blank text", () => {
    expect(textBlocks("  \n\n ")).toEqual([]);
  });
});

describe("previewText", () => {
  // Himalayas and Jobicy descriptions link the company name (production, 2026-12-10).
  it("keeps a link's text and drops its URL", () => {
    expect(previewText("About [Acieta](https://himalayas.app/companies/acieta) As a leading integrator")).toBe(
      "About Acieta As a leading integrator"
    );
  });

  it("keeps an image's alt text and drops Markdown marks", () => {
    expect(previewText("## **Role** ![logo](https://x.test/a.png) `Go`")).toBe(" Role logo Go");
  });

  // Turndown's own output for linked images, titled links and escaped text (trommel's converter).
  it("reads turndown's linked images, titled links and escapes", () => {
    expect(
      previewText(
        "[![logo](https://x.test/l.png)](https://x.test) [Acme \\[EU\\]](https://a.co \"Acme site\") uses snake\\_case and C\\# at [Foo](https://w.org/Foo_\\(bar\\))."
      )
    ).toBe("logo Acme [EU] uses snake_case and C# at Foo.");
  });

  it("stays fast on a long run of unmatched brackets", () => {
    const start = Date.now();
    previewText("[".repeat(200_000));
    expect(Date.now() - start).toBeLessThan(200);
  });

  it("leaves brackets that are not links", () => {
    expect(previewText("Salary [USD] (negotiable)")).toBe("Salary [USD] (negotiable)");
  });
});

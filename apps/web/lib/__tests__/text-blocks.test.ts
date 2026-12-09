import { textBlocks } from "../text-blocks";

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

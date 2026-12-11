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
    expect(previewText("## **Role** ![logo](https://x.test/a.png) `Go`")).toBe("Role logo Go");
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

  it("keeps a # that is not a heading marker", () => {
    expect(previewText("Skills: C#, F# and #remote work")).toBe("Skills: C#, F# and #remote work");
    expect(previewText("#Hiring now")).toBe("#Hiring now");
  });

  it("drops heading markers at a line start", () => {
    expect(previewText("## Role\n### Duties")).toBe("Role\nDuties");
  });

  it("drops HTML tags, keeping their text and the space between blocks", () => {
    expect(previewText("<p>Build <b>APIs</b><br/>in Go</p>")).toBe("Build APIs in Go");
    expect(previewText("<p>About us</p><p>We build</p><ul><li>Go</li><li>Rust</li></ul>")).toBe("About us We build Go Rust");
  });

  it("keeps angle brackets that are not tags", () => {
    expect(previewText("Pay < 100k, experience > 5 years. I <3 Go")).toBe("Pay < 100k, experience > 5 years. I <3 Go");
    expect(previewText("Mail <jobs@acme.test> or see <https://acme.test>")).toBe("Mail <jobs@acme.test> or see <https://acme.test>");
  });

  it("keeps generics", () => {
    expect(previewText("Use List<String>, Map<K, V>, Promise<void> and Array<int>")).toBe("Use List<String>, Map<K, V>, Promise<void> and Array<int>");
    expect(previewText("Optional<Object> Map<String,Object> <T extends X> Vec<u8>")).toBe("Optional<Object> Map<String,Object> <T extends X> Vec<u8>");
  });

  it("still drops real tags, any case", () => {
    expect(previewText('<a href="x">Acme</a> <img src=x> is <strong>hiring</strong></div>')).toBe("Acme is hiring");
    expect(previewText("<P>Legacy</P><BR>caps")).toBe("Legacy caps");
    expect(previewText('<label>Pay</label> <time>2026</time> <script>x</script><form>f</form>')).toBe("Pay 2026 f");
  });

  it("drops SVG, style, script, noscript and template contents", () => {
    expect(previewText('<svg><title>Company logo</title><path d="M12 0"/></svg> ACME hires.')).toBe("ACME hires.");
    expect(previewText("<style>.a{}</style> Hi")).toBe("Hi");
    expect(previewText("<script>x=1</script> Apply")).toBe("Apply");
    expect(previewText("<noscript>Enable JS</noscript> Go <template><p>t</p></template>now")).toBe("Go now");
    expect(previewText("<svg/> text")).toBe("text");
    expect(previewText("Lead <svg><path/> never closed")).toBe("Lead");
    expect(previewText(`<svg>${"<path/>".repeat(500)}</svg> ACME hires.`)).toBe("ACME hires.");
    expect(previewText("List<String>, <3 and <svgfoo>")).toBe("List<String>, <3 and <svgfoo>");
    expect(previewText('Lead <svg viewBox="0 0 1 1"> never closed')).toBe("Lead");
    expect(previewText("<SVG>a</Svg > b")).toBe("b");
  });

  it("keeps prose after a bare unclosed tag", () => {
    expect(previewText("Learn <script> injection basics. We are hiring.")).toBe("Learn injection basics. We are hiring.");
    expect(previewText("Know <svg> and <canvas>. <style>.a{}</style>Apply")).toBe("Know and <canvas>. Apply");
    expect(previewText("<template> then <noscript> text")).toBe("then text");
  });

  // Accepted: a lazy match ends at the first close, so an inner element's close leaks what follows it.
  it("leaves text after a nested svg's inner close", () => {
    expect(previewText("<svg><svg>a</svg>LEAK</svg>")).toBe("LEAK");
  });

  it("stays fast on many unclosed svg tags", () => {
    const start = Date.now();
    previewText("<svg>".repeat(200) + "x".repeat(1_000_000));
    previewText("<svg> a ".repeat(100_000) + "</svgx>".repeat(1_000));
    expect(Date.now() - start).toBeLessThan(200);
  });

  it("spaces every block tag", () => {
    expect(previewText("<pre>code</pre>text")).toBe("code text");
    expect(previewText("<dl><dt>Role</dt><dd>Go</dd></dl>")).toBe("Role Go");
    expect(previewText("a<hr>b")).toBe("a b");
    expect(previewText("<header>H</header><article>A</article><footer>F</footer>")).toBe("H A F");
    expect(previewText("<nav>n</nav><aside>s</aside><figure>f<figcaption>c</figcaption></figure><details><summary>s</summary>d</details>q")).toBe("n s f c s d q");
    expect(previewText("<table><tr><th>a</th><td>b</td></tr></table>")).toBe("a b");
  });

  it("drops setext heading underlines", () => {
    expect(previewText("About us\n========\nWe ship\n---\nfast")).toBe("About us\nWe ship\nfast");
  });
});

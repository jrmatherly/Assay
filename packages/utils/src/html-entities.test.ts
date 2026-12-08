import { decodeHtmlEntities } from "./html-entities";

describe("decodeHtmlEntities", () => {
  it("decodes named entities", () => {
    expect(decodeHtmlEntities("R&amp;D Engineer")).toBe("R&D Engineer");
    expect(decodeHtmlEntities("Sales &ndash; EMEA &AMP; APAC")).toBe("Sales – EMEA & APAC");
    expect(decodeHtmlEntities("&Eacute;cole &eacute;t&eacute;")).toBe("École été");
  });

  // Country names in job locations.
  it("decodes ô and ç", () => {
    expect(decodeHtmlEntities("C&ocirc;te d&#39;Ivoire")).toBe("Côte d'Ivoire");
    expect(decodeHtmlEntities("Cura&ccedil;ao")).toBe("Curaçao");
    expect(decodeHtmlEntities("&Ocirc;&Ccedil;")).toBe("ÔÇ");
  });

  it("decodes double-escaped text", () => {
    expect(decodeHtmlEntities("&amp;amp;")).toBe("&");
  });

  it("decodes decimal and hex references", () => {
    expect(decodeHtmlEntities("&#8217;")).toBe("’");
    expect(decodeHtmlEntities("&#x2019;")).toBe("’");
    expect(decodeHtmlEntities("&#038;")).toBe("&");
  });

  // jobindex's Danish titles.
  it("decodes upper-case hex references", () => {
    expect(decodeHtmlEntities("&#xF8;&#xE6;&#xE5;")).toBe("øæå");
  });

  it("leaves unknown names and bare ampersands as written", () => {
    expect(decodeHtmlEntities("&foo;")).toBe("&foo;");
    expect(decodeHtmlEntities("AT&T")).toBe("AT&T");
  });
});

import { allCandidateSkills, candidateSkills } from "./candidate-skills";

describe("allCandidateSkills", () => {
  it("keeps the CV's skills the profile lacks, profile first, without repeats", () => {
    expect(allCandidateSkills(["Go", "TypeScript"], ["typescript", "Rust"])).toEqual(["Go", "TypeScript", "Rust"]);
  });

  it("ignores what is not a string array", () => {
    expect(allCandidateSkills(undefined, [" SQL ", 1, ""])).toEqual(["SQL"]);
  });
});

describe("candidateSkills", () => {
  it("uses the profile's skills and leaves out the CV's, which the upload already merged", () => {
    expect(candidateSkills(["TypeScript", "Go"], ["TypeScript", "Rust"])).toEqual(["TypeScript", "Go"]);
  });

  it("uses the CV's skills when the profile has none", () => {
    expect(candidateSkills([], ["Rust", "SQL"])).toEqual(["Rust", "SQL"]);
    expect(candidateSkills(null, ["Rust"])).toEqual(["Rust"]);
    expect(candidateSkills(["", "  "], ["Rust"])).toEqual(["Rust"]);
  });

  it("drops duplicates and case variants, keeping the first spelling", () => {
    expect(candidateSkills(["React", "react", " REACT ", "Node.js", "node.js"], [])).toEqual(["React", "Node.js"]);
  });

  it("trims, drops blanks and ignores what is not a string array", () => {
    expect(candidateSkills([" SQL ", "", 42, null, "Go"], undefined)).toEqual(["SQL", "Go"]);
    expect(candidateSkills("TypeScript", { skills: ["Go"] })).toEqual([]);
  });
});

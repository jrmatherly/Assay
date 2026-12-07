import { deriveWorkMode } from "./work-mode";

const job = { title: "Software Engineer" };

// Description text is copied from real postings sampled on 2026-12-07.
describe("deriveWorkMode", () => {
  it.each([
    ["Ever Jobs' Hybrid wins over its isRemote", { workFromHomeType: "Hybrid", isRemote: true }, "hybrid"],
    ["Hybrid or Remote is remote", { workFromHomeType: "Hybrid or Remote" }, "remote"],
    ["On Site", { workFromHomeType: "On Site" }, "onsite"],
    ["isRemote true", { isRemote: true }, "remote"],
    ["a hybrid title", { title: "Senior Engineer (Hybrid)" }, "hybrid"],
    ["a remote location", { locationText: "Remote, US" }, "remote"],
    ["a hybrid work model", { description: "You will join a hybrid work model within Germany." }, "hybrid"],
    ["days in the office", { description: "We expect 3 days a week in the office." }, "hybrid"],
    [
      "the designation boilerplate",
      { description: "regardless of whether the role is designated as on-site, hybrid or remote" },
      "unknown",
    ],
    ["hybrid cloud", { description: "experience with hybrid cloud" }, "unknown"],
    ["fully remote", { description: "This is a fully remote position." }, "remote"],
    ["a remote role", { description: "This is a **remote role** open across the US." }, "remote"],
    ["not remote", { description: "Please note: this is not remote. This is a remote role in name only." }, "unknown"],
    ["an on-site role", { description: "This is an on-site role in Austin." }, "onsite"],
    ["in person meetings", { description: "Attend 3 or more virtual or in person meetings." }, "unknown"],
    ["on-site lab work", { description: "Requires regular on-site laboratory work." }, "unknown"],
    ["an unknown workFromHomeType", { workFromHomeType: "Flexible" }, "unknown"],
    ["isRemote false and nothing else", { isRemote: false }, "unknown"],
  ] as const)("%s", (_label, input, expected) => {
    expect(deriveWorkMode({ ...job, ...input })).toBe(expected);
  });
});

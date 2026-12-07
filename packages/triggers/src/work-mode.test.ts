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
    ["not a remote position", { description: "Please note this is not a remote position." }, "unknown"],
    ["on-site, not remote", { description: "This is an on-site role, not a remote role." }, "onsite"],
    ["not fully remote", { description: "This is not a fully remote role." }, "unknown"],
    ["not hybrid", { description: "This is not a hybrid role." }, "unknown"],
    ["a Not Remote title", { title: "Warehouse Associate (Not Remote)" }, "unknown"],
    ["a Non-Remote title", { title: "Engineer - Non-Remote" }, "unknown"],
    ["a non-hybrid title", { title: "Engineer (Non-Hybrid)" }, "unknown"],
    // What the posting says about the role beats what it says about the company or a perk.
    ["a remote-first company, an on-site role", { description: "We are a remote-first company, but this role is on-site in Austin." }, "onsite"],
    ["remote-first, then an on-site role", { description: "Remote-first company. This is an on-site role." }, "onsite"],
    ["remote-first, then a hybrid role", { description: "We're a remote-first company. This role is hybrid, 3 days in our NYC office." }, "hybrid"],
    ["a remote-work perk", { description: "Benefits: work fully remote for up to 4 weeks a year. Office in Berlin." }, "unknown"],
    ["remote teams, an in-office role", { description: "Unlike our fully remote teams, this role is in-office." }, "onsite"],
    ["a fully remote role", { description: "This is a fully remote role open across the EU." }, "remote"],
    ["100% remote position", { description: "A 100% remote position with quarterly offsites." }, "remote"],
    ["Work Location: Remote", { description: "Pay: $90k. Work Location: Remote" }, "remote"],
    ["Location type: Hybrid", { description: "Location type: Hybrid" }, "hybrid"],
    ["an unknown workFromHomeType", { workFromHomeType: "Flexible" }, "unknown"],
    ["isRemote false and nothing else", { isRemote: false }, "unknown"],
  ] as const)("%s", (_label, input, expected) => {
    expect(deriveWorkMode({ ...job, ...input })).toBe(expected);
  });
});

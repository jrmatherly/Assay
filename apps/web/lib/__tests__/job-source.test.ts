/**
 * Adzuna's free API tier lets a site show its jobs to other people only with an "Adzuna" label
 * linked to adzuna.com on each job (owner, 2026-12-08: Assay is used by others). Every other source
 * stays plain text. Rendered to static markup (Jest runs in Node).
 */
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// lucide-react's CJS build can't be require()d by this CJS Jest.
jest.mock("lucide-react", () => new Proxy({}, { get: () => () => null }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("@/components/chat/chat-context", () => ({
  useChatContext: () => ({ setInitialPrompt: jest.fn(), focusChatInput: jest.fn() }),
}));
jest.mock("@/components/canvas/evaluation-card", () => ({}));
jest.mock("@ever-hust/ui/dialog", () => {
  const pass = ({ children }: { children?: ReactNode }) => children;
  return { Dialog: pass, DialogContent: pass, DialogHeader: pass, DialogTitle: pass, DialogDescription: pass };
});

import { JobCard, type JobCardData } from "@/components/canvas/job-card";
import { JobCompareDialog } from "@/components/canvas/job-compare-dialog";
import { JobSource } from "@/components/canvas/job-source";

function job(extra: Partial<JobCardData> = {}): JobCardData {
  return {
    id: 42,
    externalId: "ext-42",
    title: "Backend Engineer",
    companyName: "Acme",
    companyLogo: null,
    companyUrl: null,
    jobUrl: null,
    applyUrl: null,
    locationCity: null,
    locationState: null,
    locationCountry: null,
    isRemote: false,
    jobType: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryInterval: null,
    description: null,
    skills: null,
    site: "linkedin",
    datePosted: null,
    jobLevel: null,
    companyIndustry: null,
    latitude: null,
    longitude: null,
    ...extra,
  };
}

const ADZUNA_LINK = /<a [^>]*href="https:\/\/www\.adzuna\.com\/"[^>]*>\s*Adzuna\s*<\/a>/;

describe("JobSource", () => {
  it("links Adzuna jobs to adzuna.com, in a new tab", () => {
    const html = renderToStaticMarkup(createElement(JobSource, { site: "adzuna" }));
    expect(html).toMatch(ADZUNA_LINK);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('aria-label="Adzuna (opens in new tab)"');
  });

  it("shows any other source as plain text", () => {
    expect(renderToStaticMarkup(createElement(JobSource, { site: "linkedin" }))).toBe("linkedin");
  });
});

describe("Adzuna label on job lists", () => {
  it("the job card and the compare dialog link an Adzuna job to adzuna.com", () => {
    expect(renderToStaticMarkup(createElement(JobCard, { job: job({ site: "adzuna" }) }))).toMatch(ADZUNA_LINK);
    const compare = renderToStaticMarkup(
      createElement(JobCompareDialog, { jobs: [job({ id: 1, site: "adzuna" }), job({ id: 2 })], open: true, onOpenChange: () => {} }),
    );
    expect(compare).toMatch(ADZUNA_LINK);
  });

  it("the job card shows no Adzuna link for another source", () => {
    expect(renderToStaticMarkup(createElement(JobCard, { job: job() }))).not.toContain("adzuna.com");
  });
});

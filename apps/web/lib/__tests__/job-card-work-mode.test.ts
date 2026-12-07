/**
 * A job card shows a Remote or Hybrid badge from the job's work mode, and nothing for one the
 * posting doesn't state. The compare dialog names every mode, so a job that doesn't say is "Not
 * stated", never "On-site". Rendered to static markup (Jest runs in Node).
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

const card = (data: JobCardData) => renderToStaticMarkup(createElement(JobCard, { job: data }));
const badge = (text: string) => new RegExp(`>\\s*${text}\\s*</`);

describe("JobCard work mode", () => {
  it("shows Hybrid for a hybrid job", () => {
    const html = card(job({ workMode: "hybrid" }));
    expect(html).toMatch(badge("Hybrid"));
    expect(html).not.toMatch(badge("Remote"));
  });

  it("shows Remote for a remote job, and for a row not yet backfilled that is_remote flags", () => {
    expect(card(job({ workMode: "remote", isRemote: true }))).toMatch(badge("Remote"));
    expect(card(job({ workMode: null, isRemote: true }))).toMatch(badge("Remote"));
  });

  it("shows no work-mode badge when the posting doesn't say", () => {
    for (const data of [job({ workMode: "unknown" }), job({ workMode: null }), job()]) {
      const html = card(data);
      expect(html).not.toMatch(badge("Hybrid"));
      expect(html).not.toMatch(badge("Remote"));
      expect(html).not.toMatch(badge("Not stated"));
    }
  });
});

describe("JobCompareDialog work mode row", () => {
  it("names each job's work mode, Not stated when the posting doesn't say", () => {
    const html = renderToStaticMarkup(
      createElement(JobCompareDialog, {
        jobs: [job({ id: 1, workMode: "unknown" }), job({ id: 2, workMode: "hybrid" }), job({ id: 3, workMode: "onsite" })],
        open: true,
        onOpenChange: () => {},
      }),
    );
    expect(html).toContain("Work mode");
    expect(html).toContain("Not stated");
    expect(html).toContain("Hybrid");
    expect(html).toContain("On-site");
  });
});

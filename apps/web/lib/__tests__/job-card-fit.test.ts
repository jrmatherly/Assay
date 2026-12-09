/**
 * On the Jobs page "Best for me" list a card shows the stored fit band. A score taken before the
 * profile changed is shown muted with "Scored before your profile changed" and an "Evaluate again"
 * button, which hands the evaluate prompt to the chat and opens /dashboard, where the evaluation
 * card renders. A job with no evaluation shows neither.
 *
 * Jest runs in Node, so the card is rendered to static markup and a click calls the onClick a
 * stubbed Button received.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// lucide-react's CJS build can't be require()d by this CJS Jest.
jest.mock("lucide-react", () => new Proxy({}, { get: () => () => null }));

type Props = Record<string, unknown> & { children?: unknown };
const mockButtons: Props[] = [];
jest.mock("@ever-hust/ui/button", () => {
  const { createElement: h } = jest.requireActual<typeof import("react")>("react");
  return {
    Button: (props: Props) => {
      mockButtons.push(props);
      const rest: Props = { ...props };
      for (const key of ["variant", "size", "children"]) delete rest[key];
      return h("button", rest, props.children as never);
    },
  };
});

const mockPush = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ push: mockPush }) }));
const mockSetInitialPrompt = jest.fn();
jest.mock("@/components/chat/chat-context", () => ({
  useChatContext: () => ({ setInitialPrompt: mockSetInitialPrompt }),
}));

// The dashboard loads the evaluation card lazily; a job card must not pull it into its bundle.
const mockEvaluationCardLoaded = jest.fn();
jest.mock("@/components/canvas/evaluation-card", () => {
  mockEvaluationCardLoaded();
  return {};
});

import { JobCard, type JobCardData } from "@/components/canvas/job-card";
import { BAND_META } from "@/components/canvas/evaluation-bands";

function job(fit: Partial<JobCardData> = {}): JobCardData {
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
    ...fit,
  };
}

function render(data: JobCardData): string {
  mockButtons.length = 0;
  return renderToStaticMarkup(createElement(JobCard, { job: data }));
}

beforeEach(() => {
  mockPush.mockClear();
  mockSetInitialPrompt.mockClear();
});

describe("JobCard stored fit", () => {
  it.each([
    ["apply_now", "Apply now"],
    ["worth_it", "Worth it"],
    ["specific_reason", "For a specific reason"],
    ["not_recommended", "Skip — here&#x27;s why"],
  ] as const)("shows the %s band as %s", (band, label) => {
    const html = render(job({ fitScore: 70, fitBand: band, fitStale: false }));
    expect(html).toContain(label);
    expect(html).toContain(BAND_META[band].pill);
    expect(html).not.toContain("Scored before your profile changed");
    expect(html).not.toContain("Evaluate again");
  });

  it("marks a stale score and offers to evaluate again", () => {
    const html = render(job({ fitScore: 70, fitBand: "worth_it", fitStale: true }));
    expect(html).toContain("Worth it");
    expect(html).not.toContain(BAND_META.worth_it.pill);
    expect(html).toContain("Scored before your profile changed");
    expect(html).toContain("Evaluate again");
  });

  it("shows nothing extra for a job with no evaluation", () => {
    for (const data of [job(), job({ fitScore: null, fitBand: null, fitStale: null })]) {
      const html = render(data);
      expect(html).not.toContain("Worth it");
      expect(html).not.toContain("Scored before");
      expect(html).not.toContain("Evaluate again");
    }
  });

  it("Evaluate again sends the evaluate prompt with the job id and opens the dashboard", () => {
    render(job({ fitScore: 70, fitBand: "worth_it", fitStale: true }));
    const button = mockButtons.find((b) => String(b["aria-label"]).startsWith("Evaluate again"));
    expect(button?.["aria-label"]).toContain("Backend Engineer");
    (button?.onClick as (e: { stopPropagation: () => void }) => void)({ stopPropagation: () => {} });
    expect(mockSetInitialPrompt).toHaveBeenCalledWith(expect.stringContaining("ID 42"), true);
    expect(mockPush).toHaveBeenCalledWith("/dashboard");
  });

  it("shows Not scored yet with an Evaluate button on an unscored Best for me card", () => {
    const html = render(job({ matchScore: 40, fitScore: null, fitBand: null, fitStale: null }));
    expect(html).toContain("Not scored yet");
    const button = mockButtons.find((b) => b["aria-label"] === "Evaluate: Backend Engineer");
    expect(button).toBeDefined();
    (button?.onClick as (e: { stopPropagation: () => void }) => void)({ stopPropagation: () => {} });
    expect(mockSetInitialPrompt).toHaveBeenCalledWith("Evaluate how well the job with ID 42 fits me", true);
    expect(mockPush).toHaveBeenCalledWith("/dashboard");
  });

  it("the fit label opens the job, where the saved evaluation shows", () => {
    const onViewDetails = jest.fn();
    mockButtons.length = 0;
    renderToStaticMarkup(
      createElement(JobCard, { job: job({ fitScore: 70, fitBand: "worth_it", fitStale: false }), onViewDetails }),
    );
    const label = mockButtons.find((b) => String(b["aria-label"]).startsWith("Open your evaluation of Backend Engineer"));
    expect(label?.["aria-label"]).toContain("Worth it");
    const stopPropagation = jest.fn();
    (label?.onClick as (e: { stopPropagation: () => void }) => void)({ stopPropagation });
    expect(onViewDetails).toHaveBeenCalledWith(42);
    // In compare mode a click on the card selects it; the label must not do that too.
    expect(stopPropagation).toHaveBeenCalled();
  });

  it("shows no Not scored label in search results", () => {
    expect(render(job({ fitScore: null, fitBand: null }))).not.toContain("Not scored yet");
  });

  it("shows no Not scored label on a scored Best for me card", () => {
    expect(render(job({ matchScore: 0, fitScore: 70, fitBand: "worth_it", fitStale: false }))).not.toContain(
      "Not scored yet",
    );
  });

  it("does not load the evaluation card", () => {
    renderToStaticMarkup(createElement(JobCard, { job: job({ fitBand: "worth_it", fitStale: false }) }));
    expect(mockEvaluationCardLoaded).not.toHaveBeenCalled();
  });
});

describe("JobCard last seen", () => {
  const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString();

  it("shows Not seen recently when no sync has seen the job for 15 days", () => {
    const html = render(job({ datePosted: daysAgo(5), updatedAt: daysAgo(15) }));
    expect(html).toContain("Not seen recently");
  });

  it("shows no last-seen badge for a job seen this week", () => {
    const html = render(job({ datePosted: daysAgo(5), updatedAt: daysAgo(3) }));
    expect(html).not.toContain("Not seen recently");
  });
});

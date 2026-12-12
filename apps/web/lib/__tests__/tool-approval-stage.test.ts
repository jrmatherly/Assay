/**
 * The chat's updateApplicationStage call waits for the user's Approve (owner's rule: nothing moves
 * an application's stage without the user's click). Its signed input holds only the application id
 * and the new stage, so the card reads the title, company and current stage from
 * GET /api/user/applications/[id], never from the model, and shows the id and the new stage in
 * every state. Jest runs in Node here (no DOM), so the card is rendered to static markup.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

type Props = Record<string, unknown> & { children?: unknown };

const mockButtons: Props[] = [];
jest.mock("@ever-hust/ui/button", () => {
  const { createElement: h } = jest.requireActual<typeof import("react")>("react");
  return {
    Button: (props: Props) => {
      mockButtons.push(props);
      const rest: Props = { ...props };
      for (const key of ["asChild", "variant", "size", "children"]) delete rest[key];
      return h("button", rest, props.children as never);
    },
  };
});
jest.mock("@ever-hust/ui/card", () => {
  const { createElement: h } = jest.requireActual<typeof import("react")>("react");
  return { Card: (props: Props) => h("div", props, props.children as never) };
});
// lucide-react's CJS build can't be require()d by this CJS Jest.
jest.mock("lucide-react", () => ({ Check: () => null, X: () => null, Briefcase: () => null }));

const mockUseQuery = jest.fn();
jest.mock("@tanstack/react-query", () => ({
  useQuery: (options: unknown) => mockUseQuery(options),
}));

import { ToolApproval } from "@/components/chat/tool-approval";

const input = { applicationId: 1, stage: "offer" };

function render(query: Record<string, unknown>, onApprove = jest.fn(), onDeny = jest.fn()): string {
  mockButtons.length = 0;
  mockUseQuery.mockReturnValue(query);
  return renderToStaticMarkup(
    createElement(ToolApproval, { toolName: "updateApplicationStage", args: input, onApprove, onDeny }),
  );
}

const loaded = (data: Record<string, unknown>) => ({ data, isError: false });

beforeEach(() => mockUseQuery.mockReset());

describe("the approval card for a stage move", () => {
  it("shows the application from the server and the move, with no raw JSON", () => {
    const html = render(loaded({ id: 1, jobTitle: "Engineer", companyName: "Acme", pipelineStage: "applied" }));
    expect(html).toContain("Move application");
    expect(html).toContain("Engineer at Acme");
    expect(html).toContain("Application #1: Applied → Offer");
    expect(html).not.toContain("applicationId");
    expect(html).not.toContain("{");
  });

  it("reads the application by its id", async () => {
    render(loaded({ id: 1, jobTitle: "Engineer", companyName: "Acme", pipelineStage: "applied" }));
    const options = mockUseQuery.mock.calls[0]![0] as { queryKey: unknown; queryFn: (ctx: { signal: AbortSignal }) => Promise<unknown> };
    expect(options.queryKey).toEqual(["application", 1]);

    const fetchMock = jest.fn<Promise<Response>, [string]>(async () => new Response(JSON.stringify({ id: 1 }), { status: 200 }));
    const realFetch = global.fetch;
    global.fetch = fetchMock as never;
    try {
      await expect(options.queryFn({ signal: new AbortController().signal })).resolves.toEqual({ id: 1 });
    } finally {
      global.fetch = realFetch;
    }
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/user/applications/1");
  });

  it("shows the title alone when the job has no company", () => {
    const html = render(loaded({ id: 1, jobTitle: "Engineer", companyName: null, pipelineStage: "applied" }));
    expect(html).toContain(">Engineer<");
    expect(html).not.toContain("Engineer at");
  });

  it("shows the id and the new stage when the read fails, and the buttons still answer", () => {
    const onApprove = jest.fn();
    const onDeny = jest.fn();
    const html = render({ data: undefined, isError: true }, onApprove, onDeny);
    expect(html).toContain("Application #1");
    expect(html).toContain("→ Offer");
    expect(html).not.toContain("Applied");

    const textOf = (p: Props) => [p.children].flat(3).filter((c) => typeof c === "string").join("").trim();
    (mockButtons.find((p) => textOf(p) === "Approve")!.onClick as () => void)();
    (mockButtons.find((p) => textOf(p) === "Deny")!.onClick as () => void)();
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onDeny).toHaveBeenCalledTimes(1);
  });

  it("shows the id and the new stage while loading", () => {
    const html = render({ data: undefined, isError: false, isPending: true });
    expect(html).toContain("Application #1");
    expect(html).toContain("→ Offer");
  });

  it("escapes job text", () => {
    const html = render(loaded({ id: 1, jobTitle: "<b>x</b>", companyName: "Acme", pipelineStage: "applied" }));
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt; at Acme");
    expect(html).not.toContain("<b>x</b>");
  });
});

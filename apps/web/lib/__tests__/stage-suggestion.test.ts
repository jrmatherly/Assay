/**
 * StageSuggestion shows one suggested stage with Approve and Decline, and sends
 * one decision for one application. Jest runs in Node here (no DOM), so the
 * component is rendered to static markup and a click calls the onClick a
 * stubbed Button received, as inbox-view.test.ts does.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

type Props = Record<string, unknown> & { children?: unknown };

const mockButtons: Props[] = [];
jest.mock("@ever-hust/ui/button", () => {
  const { createElement: h } =
    jest.requireActual<typeof import("react")>("react");
  return {
    Button: (props: Props) => {
      mockButtons.push(props);
      const rest: Props = { ...props };
      for (const key of ["asChild", "variant", "size", "children"])
        delete rest[key];
      return h("button", rest, props.children as never);
    },
  };
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}));

import { toast } from "sonner";
import { StageSuggestion } from "@/components/shared/stage-suggestion";

let fetchMock: jest.Mock;
let onResolved: jest.Mock;
const realFetch = global.fetch;

beforeEach(() => {
  mockButtons.length = 0;
  jest.mocked(toast.success).mockClear();
  jest.mocked(toast.error).mockClear();
  onResolved = jest.fn();
  fetchMock = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  global.fetch = realFetch;
});

function render(extra: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(
    createElement(StageSuggestion, {
      applicationId: 7,
      stage: "interviewing",
      onResolved,
      ...extra,
    }),
  );
}

function button(text: string): Props {
  const found = mockButtons.find((p) => p.children === text);
  if (!found) throw new Error(`no button ${text}`);
  return found;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

async function click(text: string, status: number): Promise<void> {
  fetchMock.mockResolvedValueOnce({ ok: status < 400, status, json: async () => ({}) });
  render();
  (button(text).onClick as () => void)();
  await flush();
}

describe("StageSuggestion", () => {
  it("names the stage and offers exactly Approve and Decline", () => {
    const html = render();
    expect(html).toContain("Suggested update: move to Interviewing");
    expect(mockButtons.map((p) => p.children)).toEqual(["Approve", "Decline"]);
    expect(html).not.toMatch(/approve all/i);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Suggested stage change"');
  });

  it("names the job when given one", () => {
    expect(render({ jobLabel: "Engineer at Acme" })).toContain(
      "Suggested update for Engineer at Acme: move to Interviewing",
    );
  });

  it("shows the reason as text, never as markup", () => {
    const html = render({ reason: "From the email “<b>Hi</b>”" });
    expect(html).toContain("&lt;b&gt;Hi&lt;/b&gt;");
    expect(html).not.toContain("<b>");
  });

  it("Approve posts the shown stage and reports approved", async () => {
    await click("Approve", 200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/user/applications/7/suggestion");
    expect((init as RequestInit).method).toBe("POST");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      action: "approve",
      stage: "interviewing",
    });
    expect(onResolved).toHaveBeenCalledWith("approved");
    expect(toast.success).toHaveBeenCalledWith("Moved to Interviewing");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("Decline posts decline and reports declined", async () => {
    await click("Decline", 200);
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body));
    expect(body).toEqual({ action: "decline", stage: "interviewing" });
    expect(onResolved).toHaveBeenCalledWith("declined");
    expect(toast.success).toHaveBeenCalledWith("Suggestion dismissed");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("a 409 reports stale", async () => {
    await click("Approve", 409);
    expect(onResolved).toHaveBeenCalledWith("stale");
    expect(toast.error).toHaveBeenCalledWith("This suggestion changed. Showing the latest.");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("any other failure reports nothing", async () => {
    await click("Approve", 500);
    expect(onResolved).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("Could not update the application");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("is described by the element the caller names", () => {
    expect(render({ describedBy: "application-7-title" })).toContain(
      'aria-describedby="application-7-title"',
    );
  });

  it("is described by its own job line when it names the job", () => {
    const html = render({ jobLabel: "Engineer at Acme" });
    const id = html.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(id).toBeDefined();
    expect(html).toMatch(new RegExp(`<p id="${id}"[^>]*>Suggested update for Engineer at Acme`));
  });
});

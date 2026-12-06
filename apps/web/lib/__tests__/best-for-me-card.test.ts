/**
 * Settings → Best for me: one switch, off by default, that turns on automatic evaluation of the
 * top unscored Best for me jobs (`preferences.autoEvaluateBestForMe`). Rendered to static markup;
 * the mutation's options are captured to run the save and the rollback.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

type MutationOptions = {
  mutationFn: (enabled: boolean) => Promise<unknown>;
  onMutate?: (enabled: boolean) => unknown;
  onError?: (err: unknown, enabled: boolean, context: unknown) => void;
  onSuccess?: () => void;
};
let mockOptions: MutationOptions | null = null;
const mockInvalidate = jest.fn();
jest.mock("@tanstack/react-query", () => ({
  useMutation: (options: MutationOptions) => {
    mockOptions = options;
    return { mutate: jest.fn(), isPending: false };
  },
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));
const mockToast = { success: jest.fn(), error: jest.fn() };
jest.mock("sonner", () => ({ toast: mockToast }));
jest.mock("lucide-react", () => new Proxy({}, { get: () => () => null }));

import { BestForMeCard } from "@/components/settings/best-for-me-card";

const render = (props: { initialEnabled: boolean; paymentsEnabled?: boolean }) =>
  renderToStaticMarkup(createElement(BestForMeCard, props));

beforeEach(() => {
  mockOptions = null;
  mockToast.error.mockClear();
  mockInvalidate.mockClear();
});

describe("BestForMeCard", () => {
  it("is off by default and the switch has an accessible name", () => {
    const html = render({ initialEnabled: false });
    expect(html).toContain('role="switch"');
    expect(html).toContain("Score my top jobs automatically");
    expect(html).not.toMatch(/checked=""/);
    expect(html).toContain('id="best-for-me"');
  });

  it("shows on when saved on", () => {
    expect(render({ initialEnabled: true })).toMatch(/checked=""/);
  });

  it("saves the change to the settings", async () => {
    render({ initialEnabled: false });
    const fetchMock = jest.fn(async () => ({ ok: true }));
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    await mockOptions!.mutationFn(true);
    expect(fetchMock).toHaveBeenCalledWith("/api/user/settings", expect.objectContaining({ method: "PATCH" }));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    expect(JSON.parse(init.body)).toEqual({ preferences: { autoEvaluateBestForMe: true } });

    mockOptions!.onSuccess?.();
    expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["user-profile"] });
  });

  it("reports a failed save", async () => {
    render({ initialEnabled: false });
    (globalThis as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: false }));
    await expect(mockOptions!.mutationFn(true)).rejects.toThrow();
    const context = mockOptions!.onMutate?.(true);
    mockOptions!.onError?.(new Error("x"), true, context);
    expect(mockToast.error).toHaveBeenCalled();
  });

  it("mentions credits only when payments are on", () => {
    expect(render({ initialEnabled: false })).not.toContain("credits");
    expect(render({ initialEnabled: false, paymentsEnabled: true })).toContain("Each evaluation uses credits.");
  });
});

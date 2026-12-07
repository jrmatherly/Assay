/**
 * Profile → Job Preferences: shows what is saved (or an empty state) with an Edit button, and
 * saves the editor's patch through PATCH /api/user/settings. Rendered to static markup; the
 * mutation's options are captured to run the save. The editor's own rules are in
 * job-preferences.test.ts.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

type MutationOptions = {
  mutationFn: (patch: Record<string, unknown>) => Promise<unknown>;
};
let mockOptions: MutationOptions | null = null;
jest.mock("@tanstack/react-query", () => ({
  useMutation: (options: MutationOptions) => {
    mockOptions = options;
    return { mutate: jest.fn(), isPending: false };
  },
}));
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock("lucide-react", () => new Proxy({}, { get: () => () => null }));

import { JobPreferencesCard } from "@/components/profile/job-preferences-card";
import type { UserPreferences } from "../api-schemas";

const render = (initial: UserPreferences) => renderToStaticMarkup(createElement(JobPreferencesCard, { initial }));

describe("JobPreferencesCard", () => {
  it("shows an empty state with an Edit button when nothing is saved", () => {
    const html = render({});
    expect(html).toContain("Job Preferences");
    expect(html).toContain("No job preferences yet");
    expect(html).toMatch(/<button[^>]*>.*Edit/);
  });

  it("shows saved values with their labels, a stored value outside the choices as written", () => {
    const html = render({
      jobTypes: ["fulltime", "full-time"],
      remotePreference: "onsite",
      timeline: "1-2-weeks",
      industries: ["Fintech"],
      targetSkills: ["Rust"],
      dealBreakers: ["No travel"],
      targetRoles: ["Staff Platform Engineer"],
    });
    expect(html).toContain("Target roles");
    expect(html).toContain("Staff Platform Engineer");
    expect(html).toContain("Full-time, full-time");
    expect(html).toContain("On-site");
    expect(html).toContain("Within 1–2 weeks");
    expect(html).toContain("Fintech");
    expect(html).toContain("Skills I want to use");
    expect(html).toContain("Rust");
    expect(html).toContain("No travel");
  });

  it("saves the patch to the settings", async () => {
    render({});
    const fetchMock = jest.fn(async () => ({ ok: true }));
    (globalThis as { fetch: unknown }).fetch = fetchMock;

    await mockOptions!.mutationFn({ dealBreakers: null });

    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, { method: string; body: string }];
    expect(path).toBe("/api/user/settings");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ preferences: { dealBreakers: null } });
  });


  it("rejects a refused save with the message to show, and none for a 429", async () => {
    render({});
    const respond = (status: number, body: unknown) =>
      jest.fn(async () => ({ ok: false, status, json: async () => body }));

    (globalThis as { fetch: unknown }).fetch = respond(401, { error: "Unauthorized" });
    await expect(mockOptions!.mutationFn({ timeline: "1-month" })).rejects.toMatchObject({
      userMessage: "Your session has ended. Sign in again to save.",
    });

    (globalThis as { fetch: unknown }).fetch = respond(429, { error: "Too many requests" });
    await expect(mockOptions!.mutationFn({ timeline: "1-month" })).rejects.toMatchObject({ userMessage: null });

    // A body that is not JSON (a proxy's HTML page) still gives the generic message.
    (globalThis as { fetch: unknown }).fetch = jest.fn(async () => ({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError("Unexpected token <");
      },
    }));
    await expect(mockOptions!.mutationFn({ timeline: "1-month" })).rejects.toMatchObject({
      userMessage: "Couldn't save. Please try again.",
    });
  });
});

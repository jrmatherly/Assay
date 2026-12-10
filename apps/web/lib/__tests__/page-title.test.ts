import { pageTitle } from "../page-title";

describe("pageTitle", () => {
  it.each([
    ["/dashboard", "Dashboard"], ["/jobs", "Jobs"], ["/jobs/3560", "Job"], ["/companies/acme", "Company"],
    ["/inbox", "Inbox"], ["/applications", "Applications"], ["/favorites", "Saved Jobs"], ["/alerts", "Alerts"],
    ["/profile", "Profile"], ["/settings", "Settings"], ["/settings/api-docs", "API Documentation"], ["/account", "Account"],
    ["/subscriptions", "Subscriptions"], ["/organizations", "Organizations"], ["/organizations/42", "Organizations"],
    ["/referral", "Referral Program"], ["/developer", "Developer API"],
    ["/admin", "Admin"], ["/admin/users", "Admin · Users"], ["/admin/jobs", "Admin · Jobs"],
    ["/admin/analytics", "Admin · Analytics"], ["/admin/branding", "Admin · Branding"], ["/admin/ai-config", "Admin · AI Config"],
  ])("%s is %s", (path, title) => expect(pageTitle(path)).toBe(title));
  it("gives an unknown path no title", () => {
    expect(pageTitle("/nowhere")).toBe("");
    expect(pageTitle("/")).toBe("");
  });
});

// Literal labels matching the sidebars' nav: lib/ must not import client components.
const TITLES: Record<string, string> = {
  dashboard: "Dashboard",
  jobs: "Jobs",
  companies: "Company",
  inbox: "Inbox",
  applications: "Applications",
  favorites: "Saved Jobs",
  alerts: "Alerts",
  profile: "My Profile",
  settings: "Settings",
  account: "Account",
  subscriptions: "Subscriptions",
  organizations: "Organizations",
  referral: "Referral Program",
  developer: "Developer API",
};

const ADMIN_TITLES: Record<string, string> = {
  users: "Users",
  jobs: "Jobs",
  analytics: "Analytics",
  branding: "Branding",
  "ai-config": "AI Config",
};

/** The phone top bar's title for a path; "" for a path it doesn't know. */
export function pageTitle(pathname: string): string {
  const [first, second] = pathname.split("/").filter(Boolean);
  if (!first) return "";
  if (first === "admin") {
    if (!second) return "Admin";
    const label = ADMIN_TITLES[second];
    return label ? `Admin · ${label}` : "Admin";
  }
  if (first === "jobs" && second) return "Job";
  return TITLES[first] ?? "";
}

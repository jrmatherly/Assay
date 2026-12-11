import { getPocketIdRoleGroups, getPocketIdSessionMaxHours, roleFromGroups } from "./pocket-id-role";

describe("roleFromGroups", () => {
  const map = { admin: ["assay_admins"], recruiter: ["assay_recruiters"] };

  it.each([
    [undefined, null],
    ["assay_admins", null],
    [[], "user"],
    [["assay_admins"], "admin"],
    [["assay_recruiters", "other"], "recruiter"],
    [["assay_recruiters", "assay_admins"], "admin"],
    [["assay_admin"], "user"],
    [[1, null, "assay_admins"], "admin"],
  ])("%j -> %s", (groups, role) => {
    expect(roleFromGroups(groups, map)).toBe(role);
  });
});

describe("getPocketIdRoleGroups", () => {
  it("is null with both settings unset or blank", () => {
    expect(getPocketIdRoleGroups({})).toBeNull();
    expect(getPocketIdRoleGroups({ POCKET_ID_ADMIN_GROUPS: " ", POCKET_ID_RECRUITER_GROUPS: "," })).toBeNull();
  });

  it("splits on commas and trims each name", () => {
    expect(getPocketIdRoleGroups({ POCKET_ID_ADMIN_GROUPS: " assay_admins , x " })).toEqual({
      admin: ["assay_admins", "x"],
      recruiter: [],
    });
  });

  it("works with only the recruiter groups set", () => {
    expect(getPocketIdRoleGroups({ POCKET_ID_RECRUITER_GROUPS: "assay_recruiters" })).toEqual({
      admin: [],
      recruiter: ["assay_recruiters"],
    });
  });
});

describe("getPocketIdSessionMaxHours", () => {
  it.each([
    [undefined, 24],
    ["8", 8],
    ["0", 24],
    ["-3", 24],
    ["abc", 24],
    ["168", 168],
    ["169", 24],
    ["1e10", 24],
  ])("%s -> %d", (value, hours) => {
    expect(getPocketIdSessionMaxHours({ POCKET_ID_SESSION_MAX_HOURS: value })).toBe(hours);
  });
});

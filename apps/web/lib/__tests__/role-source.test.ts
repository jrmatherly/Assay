import { roleComesFromPocketId } from "../role-source";

describe("roleComesFromPocketId", () => {
  const groups = { POCKET_ID_ADMIN_GROUPS: "assay_admins" };

  it("is true for a Pocket ID user while role groups are set", () => {
    expect(roleComesFromPocketId(true, groups)).toBe(true);
  });

  it("is false for a user without a Pocket ID account", () => {
    expect(roleComesFromPocketId(false, groups)).toBe(false);
  });

  it("is false with the role groups unset", () => {
    expect(roleComesFromPocketId(true, {})).toBe(false);
  });
});

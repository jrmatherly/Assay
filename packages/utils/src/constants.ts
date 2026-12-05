export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME ?? "Assay";
export const APP_URL =
  process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:8443";

/**
 * Most job alerts one user can hold. POST /api/user/alerts and the AI
 * create-alert tool both refuse a new alert once the user has this many.
 */
export const MAX_ALERTS_PER_USER = 20;

/**
 * Most skills a profile holds, and the longest one the profile accepts. The skills editor saves
 * the whole list, so a stored list beyond either limit could never be edited again. Every bound
 * on a skills list uses the count. The profile schema, the CV upload merge and the editor's
 * input use the length.
 */
export const MAX_PROFILE_SKILLS = 100;
export const MAX_PROFILE_SKILL_LENGTH = 100;

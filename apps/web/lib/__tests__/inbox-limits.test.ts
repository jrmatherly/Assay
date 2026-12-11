import { INBOX_MAIL_RETENTION_DAYS } from "@ever-hust/triggers/work";
import { FIRST_SYNC_LOOKBACK_DAYS } from "../inbox-limits";

// The sync skips mail older than its lookback because the cleanup would delete it the next day.
it("the sync's lookback equals the cleanup's inbox-mail retention", () => {
  expect(FIRST_SYNC_LOOKBACK_DAYS).toBe(INBOX_MAIL_RETENTION_DAYS);
});

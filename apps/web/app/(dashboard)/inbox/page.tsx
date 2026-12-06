import { APP_NAME } from "@ever-hust/utils";
import type { Metadata } from "next";
import { InboxPageClient } from "@/components/inbox/inbox-page-client";
import { gmailOauthConfigured } from "@/lib/gmail-oauth";

// Read the Gmail OAuth settings per request, not at build: the published image is built without them.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Inbox",
  description: `Connect your email to send and receive job-search replies inside ${APP_NAME}.`,
};

export default function InboxPage() {
  return <InboxPageClient gmailOAuth={gmailOauthConfigured()} />;
}

import type { Metadata } from "next";
import { APP_NAME } from "@ever-hust/utils";

// The settings layout's plain "Settings" title ends the dashboard's title template for its children.
export const metadata: Metadata = {
  title: { absolute: `API Documentation | ${APP_NAME}` },
};

export default function ApiDocsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}

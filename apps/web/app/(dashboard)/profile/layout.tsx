import { APP_NAME } from "@ever-hust/utils";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Profile",
  description: `View and manage your ${APP_NAME} profile, CV, and job history.`,
};

export default function ProfileLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}

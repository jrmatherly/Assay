import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Developer API",
};

export default function DeveloperLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}

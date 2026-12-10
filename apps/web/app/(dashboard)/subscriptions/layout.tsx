import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Subscriptions",
};

export default function SubscriptionsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}

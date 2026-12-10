"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

export const TOP_BAR_ACTIONS_ID = "top-bar-actions";

/** The phone-only bar above <main>: menu button, page title, and a slot for the page's actions. */
export function MobileTopBar({ menuButton, title }: { menuButton: React.ReactNode; title: string }) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-card px-1.5 md:hidden">
      {menuButton}
      <span className="min-w-16 flex-1 truncate text-sm font-semibold">{title}</span>
      <div id={TOP_BAR_ACTIONS_ID} className="flex min-w-0 items-center gap-1 empty:hidden" />
    </header>
  );
}

/** Renders a page's actions into the phone top bar's slot. */
export function TopBarActions({ children }: { children: React.ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  // shortcut: one slot per document, found by id, and nothing renders where a layout has no bar;
  // switch to a context ref if a layout ever renders two bars or a page needs its actions without one.
  useEffect(() => setSlot(document.getElementById(TOP_BAR_ACTIONS_ID)), []);
  return slot ? createPortal(children, slot) : null;
}

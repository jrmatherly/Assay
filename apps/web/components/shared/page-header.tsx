"use client";

import { useLayoutEffect } from "react";
import type { LucideIcon } from "lucide-react";
import { Badge } from "@ever-hust/ui/badge";
import { cn } from "@ever-hust/ui/lib/utils";
import { useTopBarTitleStore } from "@/lib/stores/top-bar-store";

interface PageHeaderProps {
  /** Icon displayed before the title */
  icon: LucideIcon;
  /** Page title */
  title: string;
  /** Optional description below the title */
  description?: string;
  /** Optional count shown as a badge next to the title */
  count?: number;
  /** Custom icon className (e.g., for coloring) */
  iconClassName?: string;
  /** Additional content rendered to the right of the title */
  actions?: React.ReactNode;
  /** Container className override */
  className?: string;
}

/**
 * Reusable page header for dashboard pages.
 * Provides consistent layout: icon + title + optional badge + description.
 * On phones the title and count show in the top bar instead; the h1 stays for screen readers.
 *
 * @example
 * ```tsx
 * <PageHeader
 *   icon={Heart}
 *   title="Favorites"
 *   description="Jobs you've saved for later."
 *   count={favorites.length}
 *   iconClassName="text-red-500"
 * />
 * ```
 */
export function PageHeader({
  icon: Icon,
  title,
  description,
  count,
  iconClassName,
  actions,
  className,
}: PageHeaderProps) {
  const setTitle = useTopBarTitleStore((s) => s.setTitle);
  // A layout effect, not a passive one: a navigation is a transition, whose passive effects run after paint,
  // so the bar would show the old page's title for a frame. This sets the title before the browser paints.
  useLayoutEffect(() => {
    setTitle(count ? `${title} · ${count.toLocaleString()}` : title);
    return () => setTitle(null);
  }, [setTitle, title, count]);

  return (
    <div className={cn("border-b px-4 py-4 sm:px-6", !description && !actions && "max-md:sr-only", className)}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Icon
            className={cn("h-6 w-6 shrink-0 max-md:hidden", iconClassName)}
            aria-hidden="true"
          />
          <h1 className="text-2xl font-bold max-md:sr-only">{title}</h1>
          {count !== undefined && count > 0 && (
            <Badge variant="secondary" className="ml-1 max-md:hidden">
              {count}
            </Badge>
          )}
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {description && (
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      )}
    </div>
  );
}

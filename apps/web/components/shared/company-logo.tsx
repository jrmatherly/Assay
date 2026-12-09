"use client";

import { useEffect, useRef, useState } from "react";
import { Building2 } from "lucide-react";
import { cn } from "@ever-hust/ui/lib/utils";
import { safeImageUrl } from "@/lib/safe-url";

// Mid tones, readable on both the light and the dark card.
const INITIAL_COLORS = [
  "bg-sky-500/15 text-sky-500",
  "bg-emerald-500/15 text-emerald-500",
  "bg-violet-500/15 text-violet-500",
  "bg-amber-500/15 text-amber-500",
  "bg-rose-500/15 text-rose-500",
  "bg-teal-500/15 text-teal-500",
];

/** The first character of a company name, upper-cased, or null when there is none. */
export function companyInitial(name: string | null | undefined): string | null {
  const first = Array.from(name?.trim() ?? "")[0];
  return first ? first.toUpperCase() : null;
}

function initialColor(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return INITIAL_COLORS[hash % INITIAL_COLORS.length]!;
}

/**
 * A company's logo, sized by `className`, for inside the caller's logo box. Shows the company's
 * initial when the URL is unusable or the image fails to load (a third-party host or the user's
 * browser can block it).
 */
export function CompanyLogo({
  src,
  name,
  className,
}: {
  src: string | null | undefined;
  name: string | null | undefined;
  className?: string;
}) {
  const url = safeImageUrl(src);
  const imgRef = useRef<HTMLImageElement>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  // A server-rendered image can fail before hydration attaches onError. decode() rejects for a
  // broken image; naturalWidth can be 0 for a loaded SVG without a size. currentSrc is empty
  // while a lazy image waits to be requested.
  useEffect(() => {
    const img = imgRef.current;
    if (url && img?.complete && img.currentSrc) img.decode().catch(() => setFailedUrl(url));
  }, [url]);

  if (url && failedUrl !== url) {
    return (
      <img
        ref={imgRef}
        src={url}
        alt={name ? `${name} logo` : "Company logo"}
        className={cn("rounded object-contain", className)}
        loading="lazy"
        decoding="async"
        onError={() => setFailedUrl(url)}
      />
    );
  }

  const initial = companyInitial(name);
  if (!initial) {
    return (
      <span role="img" aria-label="Company logo" className={cn("grid place-items-center", className)}>
        <Building2 className="size-3/5 text-muted-foreground" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={`${name} logo`}
      className={cn("grid place-items-center rounded font-semibold", initialColor(name!.trim()), className)}
    >
      {initial}
    </span>
  );
}

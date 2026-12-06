import Link from "next/link";

export interface BestForMeNoteData {
  text: string;
  href?: string;
}

/** One line above the Best for me list: why it cannot rank yet, or what automatic scoring is doing. */
export function BestForMeNote({ note }: { note: BestForMeNoteData | null | undefined }) {
  if (!note) return null;
  return (
    <p role="status" className="px-4 pb-2 text-xs text-muted-foreground">
      {note.href ? (
        <Link href={note.href} className="underline underline-offset-2 hover:text-foreground">
          {note.text}
        </Link>
      ) : (
        note.text
      )}
    </p>
  );
}

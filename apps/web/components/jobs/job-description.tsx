import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import { cn } from "@ever-hust/ui/lib/utils";

interface JobDescriptionProps {
  content: string;
  className?: string;
}

/**
 * Renders a job description as Markdown (GitHub-flavored) with a popular,
 * well-maintained stack: react-markdown + remark-gfm. Job descriptions in the
 * corpus are sometimes Markdown and sometimes embed raw HTML, so rehype-raw
 * parses embedded HTML and rehype-sanitize strips anything unsafe (scripts,
 * event handlers, javascript: URLs) before render.
 */
export function JobDescription({ content, className }: JobDescriptionProps) {
  return (
    <div className={cn("prose prose-sm sm:prose-base prose-h1:text-xl prose-h2:text-lg prose-h3:text-base", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeRaw, rehypeSanitize]}
        components={{
          a: ({ ...props }) => (
            <a {...props} target="_blank" rel="noopener noreferrer nofollow" />
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

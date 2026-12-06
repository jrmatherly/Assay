"use client";

import { memo } from "react";
import { Button } from "@ever-hust/ui/button";
import { Card } from "@ever-hust/ui/card";
import { Check, X, Briefcase } from "lucide-react";

interface ToolApprovalProps {
  toolName: string;
  args: Record<string, unknown>;
  onApprove: () => void;
  onDeny: () => void;
}

const list = (value: unknown) => (Array.isArray(value) ? value.join(", ") : "");

function getToolDisplay(toolName: string, args: Record<string, unknown>) {
  switch (toolName) {
    case "applyJob":
      return {
        title: "Apply to Job",
        description: `The AI wants to initiate an application for job #${args.jobId}.`,
        details: args.coverLetter ? `Cover letter:\n${String(args.coverLetter)}` : null,
      };
    case "submitAnswers":
      return {
        title: "Submit Answers",
        description: `The AI wants to submit these answers for application #${args.applicationId} and mark it submitted.`,
        details: Array.isArray(args.answers)
          ? (args.answers as { questionId?: unknown; answer?: unknown }[])
              .map((a) => `${String(a.questionId)}: ${String(a.answer)}`)
              .join("\n")
          : null,
      };
    case "createAlert":
      return {
        title: "Create Job Alert",
        description: `The AI wants to email you ${String(args.frequency ?? "").replaceAll("_", " ")} about new matching jobs.`,
        details:
          [list(args.keywords), list(args.locations), list(args.skills)].filter(Boolean).join(" · ") || null,
      };
    default:
      return {
        title: `Confirm: ${toolName}`,
        description: "The AI wants to perform an action that requires your approval.",
        details: JSON.stringify(args, null, 2),
      };
  }
}

/** Approve/Deny card for a tool call the server holds until the user answers. */
export const ToolApproval = memo(function ToolApproval({
  toolName,
  args,
  onApprove,
  onDeny,
}: ToolApprovalProps) {
  const display = getToolDisplay(toolName, args);

  return (
    <Card className="my-2 border-primary/20 bg-primary/5 p-4">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-primary/10 p-2">
          <Briefcase className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="flex-1">
          <p className="text-sm font-semibold">{display.title}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {display.description}
          </p>
          {display.details ? (
            // The full input the user approves: the signature binds exactly this.
            <p className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-xs text-muted-foreground">
              {display.details}
            </p>
          ) : null}
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={onApprove}>
              <Check className="mr-1.5 h-3 w-3" aria-hidden="true" />
              Approve
            </Button>
            <Button size="sm" variant="outline" onClick={onDeny}>
              <X className="mr-1.5 h-3 w-3" aria-hidden="true" />
              Deny
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
});

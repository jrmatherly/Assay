"use client";

import { useId, useState } from "react";
import { Briefcase, Pencil, Plus, X } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Badge } from "@ever-hust/ui/badge";
import { Button } from "@ever-hust/ui/button";
import { Card } from "@ever-hust/ui/card";
import { Input } from "@ever-hust/ui/input";
import type { UserPreferences } from "@/lib/api-schemas";
import {
  applyPreferencesPatch,
  choiceOptions,
  COMPANY_SIZE_CHOICES,
  JOB_TYPE_CHOICES,
  labelOf,
  LIST_LIMITS,
  planSave,
  REMOTE_CHOICES,
  ROLE_LEVEL_CHOICES,
  TIMELINE_CHOICES,
  toDraft,
  type Choice,
  type Draft,
  type ListKey,
} from "@/lib/job-preferences";
import { errorToast, throwIfRefused } from "@/lib/save-error";

/** Profile → job search preferences and deal-breakers, edited here or through the chat. */
export function JobPreferencesCard({ initial }: { initial: UserPreferences }) {
  const [saved, setSaved] = useState<UserPreferences>(initial);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Text typed in a list field but not added yet: Save adds it rather than dropping it.
  const [pending, setPending] = useState<Partial<Record<ListKey, string>>>({});
  const headingId = useId();

  const mutation = useMutation({
    mutationFn: async (patch: Record<string, unknown>) => {
      const res = await fetch("/api/user/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: patch }),
      });
      await throwIfRefused(res);
      return patch;
    },
    onSuccess: (patch) => {
      setSaved((s) => applyPreferencesPatch(s, patch));
      setDraft(null);
      toast.success("Job preferences saved");
    },
    onError: (err) => {
      const message = errorToast(err);
      if (message) toast.error(message);
    },
  });

  const save = () => {
    if (!draft) return;
    const plan = planSave(saved, draft, pending);
    setPending({});
    setError(plan.kind === "invalid" ? plan.message : null);
    if (plan.kind === "unchanged") setDraft(null);
    else setDraft(plan.draft);
    if (plan.kind === "save") mutation.mutate(plan.patch);
  };

  const set = <K extends keyof Draft>(key: K) => (value: Draft[K]) => setDraft((d) => (d ? { ...d, [key]: value } : d));
  const list = (key: ListKey) => ({
    items: draft?.[key] ?? [],
    onChange: set(key),
    text: pending[key] ?? "",
    onText: (text: string) => setPending((p) => ({ ...p, [key]: text })),
    limit: LIST_LIMITS[key],
  });

  return (
    <Card className="p-6" role="region" aria-labelledby={headingId}>
      <div className="flex items-center justify-between gap-2">
        <h2 id={headingId} className="flex items-center gap-2 text-lg font-semibold">
          <Briefcase className="h-5 w-5" aria-hidden="true" />
          Job Preferences
        </h2>
        {!draft && (
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5"
            onClick={() => {
              setError(null);
              setPending({});
              setDraft(toDraft(saved));
            }}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            Edit
          </Button>
        )}
      </div>

      {draft ? (
        <form
          className="mt-4 space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <ListField
            label="Target roles"
            hint="Job titles you're aiming for. A job ranks higher when its title has every word of one, ignoring seniority words like Senior."
            {...list("targetRoles")}
            placeholder="e.g. Platform Engineer"
          />
          <CheckboxGroup legend="Job type" choices={JOB_TYPE_CHOICES} value={draft.jobTypes} onChange={set("jobTypes")} />
          <CheckboxGroup legend="Role level" choices={ROLE_LEVEL_CHOICES} value={draft.roleLevel} onChange={set("roleLevel")} />
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField label="Minimum salary (yearly)" value={draft.salaryMin} onChange={set("salaryMin")} inputMode="numeric" placeholder="Any" />
            <TextField label="Maximum salary (yearly)" value={draft.salaryMax} onChange={set("salaryMax")} inputMode="numeric" placeholder="Any" />
            <TextField label="Currency" value={draft.salaryCurrency} onChange={set("salaryCurrency")} placeholder="USD" maxLength={10} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label="Remote preference" choices={REMOTE_CHOICES} value={draft.remotePreference} onChange={set("remotePreference")} />
            <SelectField label="Timeline" choices={TIMELINE_CHOICES} value={draft.timeline} onChange={set("timeline")} />
          </div>
          <CheckboxGroup legend="Company size" choices={COMPANY_SIZE_CHOICES} value={draft.companySizes} onChange={set("companySizes")} />
          <ListField label="Locations" {...list("locations")} placeholder="e.g. Austin, TX" />
          <ListField label="Industries" {...list("industries")} placeholder="e.g. Fintech" />
          <ListField
            label="Skills I want to use"
            hint="Used to rank jobs, never claimed as experience. Skills you have are in Skills above."
            {...list("targetSkills")}
            placeholder="e.g. Rust"
          />
          <ListField
            label="Deal-breakers"
            hint="A job that shows one is scored as not recommended."
            {...list("dealBreakers")}
            placeholder="e.g. No on-site work"
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={mutation.isPending}>
              {mutation.isPending ? "Saving…" : "Save"}
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={mutation.isPending} onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <PreferencesView prefs={saved} />
      )}
    </Card>
  );
}

function PreferencesView({ prefs }: { prefs: UserPreferences }) {
  const d = toDraft(prefs);
  const labels = (choices: Choice[], values: string[]) => values.map((v) => labelOf(choices, v)).join(", ");
  const salary = (s: string) => (s ? `${Number(s).toLocaleString()}` : "Any");
  const rows: [string, string][] = [];
  if (d.jobTypes.length) rows.push(["Job Type", labels(JOB_TYPE_CHOICES, d.jobTypes)]);
  if (d.roleLevel.length) rows.push(["Role Level", labels(ROLE_LEVEL_CHOICES, d.roleLevel)]);
  if (d.salaryMin || d.salaryMax) {
    rows.push(["Salary Range", `${salary(d.salaryMin)} - ${salary(d.salaryMax)}${d.salaryCurrency ? ` ${d.salaryCurrency}` : ""}`]);
  }
  if (d.remotePreference) rows.push(["Remote Preference", labelOf(REMOTE_CHOICES, d.remotePreference)]);
  if (d.timeline) rows.push(["Timeline", labelOf(TIMELINE_CHOICES, d.timeline)]);
  if (d.companySizes.length) rows.push(["Company Size", labels(COMPANY_SIZE_CHOICES, d.companySizes)]);
  if (d.locations.length) rows.push(["Locations", d.locations.join(", ")]);
  if (d.industries.length) rows.push(["Industries", d.industries.join(", ")]);
  const chips: [string, string[]][] = [
    ["Target roles", d.targetRoles],
    ["Skills I want to use", d.targetSkills],
    ["Deal-breakers", d.dealBreakers],
  ];

  if (rows.length === 0 && chips.every(([, v]) => v.length === 0)) {
    return (
      <p className="mt-3 text-sm text-muted-foreground">
        No job preferences yet. Add them here, or tell the assistant what you&apos;re looking for.
      </p>
    );
  }
  return (
    <div className="mt-3 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label}>
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="font-medium">{value}</p>
        </div>
      ))}
      {chips.map(([label, values]) =>
        values.length > 0 ? (
          <div key={label} className="sm:col-span-2">
            <p className="text-xs text-muted-foreground">{label}</p>
            <ul className="mt-1 flex flex-wrap gap-1.5">
              {values.map((v, i) => (
                <li key={i}>
                  <Badge variant="outline">{v}</Badge>
                </li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
    </div>
  );
}

function CheckboxGroup(props: { legend: string; choices: Choice[]; value: string[]; onChange: (v: string[]) => void }) {
  const { legend, choices, value, onChange } = props;
  return (
    <fieldset>
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
        {choiceOptions(choices, value).map((c) => (
          <label key={c.value} className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={value.includes(c.value)}
              onChange={(e) => onChange(e.target.checked ? [...value, c.value] : value.filter((v) => v !== c.value))}
            />
            {c.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function SelectField(props: { label: string; choices: Choice[]; value: string; onChange: (v: string) => void }) {
  const { label, choices, value, onChange } = props;
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select
        id={id}
        className="mt-1 block h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Not set</option>
        {choiceOptions(choices, value ? [value] : []).map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function TextField(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  inputMode?: "numeric";
  maxLength?: number;
}) {
  const { label, value, onChange, ...rest } = props;
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input id={id} className="mt-1" value={value} onChange={(e) => onChange(e.target.value)} {...rest} />
    </div>
  );
}

function ListField(props: {
  label: string;
  hint?: string;
  items: string[];
  onChange: (v: string[]) => void;
  text: string;
  onText: (text: string) => void;
  limit: { max: number; length: number };
  placeholder?: string;
}) {
  const { label, hint, items, onChange, text, onText: setText, limit, placeholder } = props;
  const id = useId();
  const full = items.length >= limit.max;

  const add = () => {
    const value = text.trim();
    if (!value || full) return;
    if (!items.some((i) => i.toLowerCase() === value.toLowerCase())) onChange([...items, value]);
    setText("");
  };

  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {items.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {items.map((item) => (
            <li key={item}>
              <Badge variant="secondary" className="gap-1 pr-1">
                {item}
                <button
                  type="button"
                  className="rounded-sm p-0.5 hover:bg-muted"
                  aria-label={`Remove ${item}`}
                  onClick={() => onChange(items.filter((i) => i !== item))}
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 flex gap-2">
        <Input
          id={id}
          value={text}
          maxLength={limit.length}
          placeholder={full ? `Up to ${limit.max}` : placeholder}
          disabled={full}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button type="button" variant="outline" size="sm" className="gap-1" disabled={full || !text.trim()} onClick={add}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add
        </Button>
      </div>
    </div>
  );
}

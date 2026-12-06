/**
 * The fork runs on its owner's infrastructure, never upstream's.
 *
 * Upstream changes are ported one commit at a time, and a port can bring back a hard-coded host.
 * These checks read the files themselves, so such a port fails here instead of in production.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..", "..", "..");

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

/** `.ts` and `.tsx` source files under `dir`, without tests, `node_modules` or `.next`. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".next" || entry.name === "__tests__") continue;
      out.push(...sourceFiles(rel));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

describe("the jobs API host", () => {
  const files = [...sourceFiles("apps/web"), ...sourceFiles("packages"), "apps/web/.env.example"];
  it.each(files)("%s does not name everjobs.ai", (rel) => {
    expect(read(rel)).not.toMatch(/everjobs\.ai/i);
  });
});

describe("apps/web/proxy.ts", () => {
  it("reads the Supabase URL at run time, not as an inlined literal", () => {
    const proxy = read("apps/web/proxy.ts");
    expect(proxy).not.toMatch(/process\.env\.NEXT_PUBLIC_SUPABASE_URL/);
    // A module-level constant name is folded into a literal and inlined too; only a function parameter is not.
    expect(proxy).toMatch(/runtimeEnv\("NEXT_PUBLIC_SUPABASE_URL"\)/);
  });
});

describe("trigger.config.ts", () => {
  const src = read("trigger.config.ts");
  it("holds no literal project id", () => expect(src).not.toMatch(/proj_[a-z0-9]{8,}/));
  it("reads TRIGGER_PROJECT_REF", () => expect(src).toContain("process.env.TRIGGER_PROJECT_REF"));
});

describe(".deploy/web/Dockerfile", () => {
  const dockerfile = read(".deploy/web/Dockerfile");
  const lines = dockerfile.split("\n");
  const froms = lines.filter((l) => l.startsWith("FROM "));

  it("pins every Node stage by digest", () => {
    const nodeFroms = lines.filter((l) => l.startsWith("FROM node:"));
    expect(nodeFroms.length).toBeGreaterThan(0);
    // Any exact x.y.z: toolchain-versions.test.ts holds every Node pin to the same one, and a
    // version written here would fail each Renovate Node update until edited by hand.
    for (const l of nodeFroms) expect(l).toMatch(/^FROM node:\d+\.\d+\.\d+-alpine[\w.]*@sha256:[0-9a-f]{64}( AS \w+)?$/);
  });
  it("runs as a numeric user", () => expect(lines).toContain("USER 1001:1001"));
  it("has a migrate target and ends with the runner", () => {
    expect(dockerfile).toContain("AS migrate");
    expect(dockerfile).toContain("AS runner");
    expect(froms[froms.length - 1]).toMatch(/AS runner$/);
  });
  it("labels the migrate image too, so the registry links it to the repository", () => {
    const migrate = dockerfile.slice(dockerfile.indexOf("AS migrate"), dockerfile.indexOf("AS runner"));
    expect(migrate).toContain("org.opencontainers.image.source");
    expect(migrate).toContain("org.opencontainers.image.revision");
  });
  it("carries OCI source and revision labels", () => {
    expect(dockerfile).toContain("org.opencontainers.image.source");
    expect(dockerfile).toContain("org.opencontainers.image.revision");
  });
  it("names none of upstream's infrastructure", () => {
    expect(dockerfile).not.toMatch(/gauzy|DigitalOcean|ghcr\.io\/ever-hust|trigger\.ever\.co|phc_[A-Za-z0-9]{20,}/i);
  });
});

const WORKFLOWS_DIR = ".github/workflows";
const KEPT = ["ci.yml", "claude-code-review.yml", "claude.yml", "release-image.yml", "trigger-deploy.yml"];
/** Workflows already in the house style. Each rework adds its file. */
const REWORKED: string[] = ["ci.yml", "release-image.yml", "trigger-deploy.yml", "claude.yml", "claude-code-review.yml"];
/** Workflows whose checkout may keep its credentials. */
const CREDENTIALS_KEPT: string[] = [];

function workflowChecks(file: string) {
  const text = read(join(WORKFLOWS_DIR, file));
  const lines = text.split("\n");

  it("pins every action to a commit with its release in a comment", () => {
    for (const line of lines.filter((l) => /^\s*(- )?uses:/.test(l))) {
      const m = line.match(/uses:\s*(\S+)\s*(.*)$/);
      expect(m?.[1]).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
      expect(m?.[2]).toMatch(/^# v\d+\.\d+\.\d+$/);
    }
  });
  it("has a concurrency block and workflow-level permissions", () => {
    expect(text).toMatch(/^concurrency:/m);
    expect(text).toMatch(/^permissions:/m);
  });
  it("starts the workflow, every job and every step name with an emoji", () => {
    const names = lines
      .filter((l) => /^name:/.test(l) || /^ {4}name:/.test(l) || /^\s+- name:/.test(l))
      .map((l) => l.replace(/^\s*(- )?name:\s*/, "").replace(/^["']|["']$/g, ""));
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(/^\p{Extended_Pictographic}/u);
  });
  it("names every step", () => {
    expect(lines.filter((l) => /^\s+- (uses|run):/.test(l))).toEqual([]);
  });
  it("gives every job a timeout", () => {
    const count = (re: RegExp) => lines.filter((l) => re.test(l)).length;
    expect(count(/^\s+timeout-minutes:/)).toBeGreaterThanOrEqual(count(/^\s+runs-on:/));
  });
  if (!CREDENTIALS_KEPT.includes(file)) {
    it("drops the token after every checkout", () => {
      lines.forEach((line, i) => {
        if (!/uses:\s*actions\/checkout@/.test(line)) return;
        // The step ends at the next line indented no deeper than its `- ` marker.
        const marker = line.trimStart().startsWith("- ") ? line.search(/\S/) : line.search(/\S/) - 2;
        const rest: string[] = [];
        for (const next of lines.slice(i + 1)) {
          if (next.trim() && next.search(/\S/) <= marker) break;
          rest.push(next);
        }
        expect(rest.some((l) => /^\s+persist-credentials:\s*false\s*(#.*)?$/.test(l))).toBe(true);
      });
    });
  }
  it("names none of upstream's infrastructure", () => {
    expect(text).not.toMatch(/ghcr\.io\/ever-hust|trigger\.ever\.co|ever-co\/ever-gauzy|do-sfo2|VERDACCIO|RUNNER_LINUX|phc_[A-Za-z0-9]{20,}|everjobs\.ai/);
  });
}

describe(".deploy/k8s", () => {
  it("holds only the two CronJob examples, not upstream's cluster manifests", () => {
    expect(readdirSync(join(ROOT, ".deploy/k8s")).sort()).toEqual(["sync-cronjob.yaml", "sync-full-cronjob.yaml"]);
  });
});

describe("workflow set", () => {
  it("holds only workflows this fork owns", () => {
    const present = readdirSync(join(ROOT, WORKFLOWS_DIR)).filter((f) => /\.ya?ml$/.test(f)).sort();
    expect(present.filter((f) => !KEPT.includes(f))).toEqual([]);
  });
});
// Jest throws on an empty table.
if (REWORKED.length > 0) {
  describe.each(REWORKED)("%s follows the house style", (file) => workflowChecks(file));
}

/** The text of one trigger under `on:`, from its key to the next key at the same depth. */
function triggerBlock(text: string, name: string): string {
  const on = text.match(/^on:\n((?:(?: .*)?\n)+)/m)?.[1] ?? "";
  return on.match(new RegExp(`^  ${name}:.*\\n((?:(?:   .*)?\\n)*)`, "m"))?.[1] ?? "";
}

/** The entries of the `push.paths-ignore` list. */
function ignoredPaths(text: string): string[] {
  const list = triggerBlock(text, "push").match(/^( +)paths-ignore:\n((?:\1 +- .+\n)+)/m)?.[2] ?? "";
  return [...list.matchAll(/- ["']?([^"'\n]+?)["']?\s*$/gm)].map((m) => m[1] ?? "");
}

/** Runs `bash <rel>` from the repository root and reports how it ended, without throwing. */
function runScript(rel: string, { stdin = "", env = {} }: { stdin?: string; env?: Record<string, string> } = {}) {
  try {
    const stdout = execFileSync("bash", [rel], { cwd: ROOT, input: stdin, env: { ...process.env, ...env }, encoding: "utf8", stdio: "pipe" });
    return { status: 0, stdout, stderr: "" };
  } catch (e) {
    const err = e as { status: number | null; stdout?: string; stderr?: string };
    return { status: err.status ?? 1, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
  }
}

const IGNORED = [".serena/**", ".specify/**", ".claude/**", ".remember/**", "docs/**",
  "README.md", "CONTRIBUTING.md", "CODE_OF_CONDUCT.md", "SECURITY.md", "LICENSE", "NOTICE"];

describe("classify-changes.sh", () => {
  const classify = (files: string[]) =>
    runScript(".github/scripts/classify-changes.sh", { stdin: files.join("\n"), env: { DOCS_ONLY_PATHS: IGNORED.join("\n") } }).stdout.trim();

  it.each([
    [["docs/superpowers/plans/x.md"], "docs_only=true"],
    [[".serena/project.yml", "README.md"], "docs_only=true"],
    [["AGENTS.md"], "docs_only=false"],
    [["CLAUDE.md"], "docs_only=false"],
    [[".github/workflows/ci.yml"], "docs_only=false"],
    [[".deploy/web/Dockerfile"], "docs_only=false"],
    [["docs/x.md", "packages/db/src/client.ts"], "docs_only=false"],
    [["README.md.bak"], "docs_only=false"],
    [["apps/docsite/x.ts"], "docs_only=false"],
    [["apps/docs/src/content/docs/index.mdx"], "docs_only=false"],
    [[], "docs_only=false"],
  ])("classify %j gives %s", (files, expected) => expect(classify(files)).toBe(expected));
});

describe("required-checks.sh", () => {
  const required = (docsOnly: string, results: string) =>
    runScript(".github/scripts/required-checks.sh", { env: { DOCS_ONLY: docsOnly, RESULTS: results } }).status;

  it.each([
    ["false", "changes=success lint=success unit=success e2e=success", 0],
    ["true", "changes=success lint=skipped unit=skipped e2e=skipped", 0],
    ["false", "changes=success lint=skipped unit=skipped e2e=skipped", 1],
    ["false", "changes=success lint=success unit=failure e2e=skipped", 1],
    ["false", "changes=success lint=success unit=success e2e=cancelled", 1],
    ["true", "changes=failure lint=skipped unit=skipped e2e=skipped", 1],
    ["false", "", 1],
  ])("required with docs_only=%s and %s exits %i", (d, r, code) => expect(required(d, r)).toBe(code));
});

describe("check-release.sh", () => {
  // runScript hands the script this process's environment: a REF_TYPE exported by the caller
  // would turn the "unset" case below into a "tag" case.
  // Through a plain record: REF_TYPE is the script's input, not a Turborepo build input.
  beforeAll(() => { delete (process.env as Record<string, string | undefined>)["REF_TYPE"]; });
  // The script asks GitHub for the commit's CI runs through `gh`. A stand-in first on PATH
  // records its arguments and answers with FAKE_GH_COUNT, or fails when FAKE_GH_FAIL is set.
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  // Made in beforeAll, not here: a describe body runs even when a name filter skips its tests.
  let bin = "";
  let ghLog = "";
  beforeAll(() => {
    bin = mkdtempSync(join(tmpdir(), "fake-gh-"));
    ghLog = join(bin, "args");
    writeFileSync(join(bin, "gh"), '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$FAKE_GH_LOG"\nif [[ -n "${FAKE_GH_FAIL:-}" ]]; then echo "gh: HTTP 403" >&2; exit 1; fi\necho "${FAKE_GH_COUNT-1}"\n');
    chmodSync(join(bin, "gh"), 0o755);
  });
  beforeEach(() => rmSync(ghLog, { force: true }));
  afterAll(() => rmSync(bin, { recursive: true, force: true }));
  const ghCalls = () => { try { return readFileSync(ghLog, "utf8").trim().split("\n"); } catch { return []; } };

  const release = (ref: string, url: string, type: string | null = "tag", extra: Record<string, string> = {}) =>
    runScript(".github/scripts/check-release.sh", {
      env: {
        PATH: `${bin}:${(process.env as Record<string, string | undefined>)["PATH"] ?? ""}`,
        FAKE_GH_LOG: ghLog, FAKE_GH_COUNT: "1", FAKE_GH_FAIL: "",
        GITHUB_SHA: SHA, GITHUB_REPOSITORY: "owner/repo",
        REF_NAME: ref, APP_URL: url, ...(type === null ? {} : { REF_TYPE: type }), ...DOCS, ...extra,
      },
    });
  const tagged = (extra: Record<string, string>) => release("v1.2.3", "https://app.example.com", "tag", extra);
  const DOCS: Record<string, string> = {
    DOCS_OPERATOR_NAME: "Example Operator", DOCS_CONTACT_EMAIL: "ops@example.com",
    DOCS_GOVERNING_LAW: "Example State, USA", DOCS_DATA_LOCATION: "servers in the United States",
    DOCS_DATA_SERVICES: "smtp,supabase", DOCS_SMTP_PROVIDER: "Example Mail",
    DOCS_LEGAL_EFFECTIVE_DATE: "2026-01-01", HAS_SCRUB_DENYLIST: "true",
  };

  it("accepts a plain release tag", () => {
    const r = release("v1.2.3", "https://app.example.com");
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("version=1.2.3");
  });
  it.each(["v1.2", "v1.2.3-rc1", "1.2.3", "v1.2.3.4", "develop", "v1.2.3 ", ""])("rejects %j", (ref) => {
    const r = release(ref, "https://app.example.com");
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toContain("is not a release tag");
  });
  // github.ref_name is "v1.2.3" for a tag and for a branch of that name. Stdout goes to
  // $GITHUB_OUTPUT, so a refusal must print nothing there.
  it.each(["branch", "", null])("rejects a release-shaped name when the ref type is %j (null: unset)", (type) => {
    const r = release("v1.2.3", "https://app.example.com", type);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("is not a tag");
  });
  it.each(["", "   "])("rejects a blank app URL %j", (url) => {
    const r = release("v1.2.3", url);
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toContain("NEXT_PUBLIC_APP_URL is not set");
  });

  // The whole call, not a prefix: an added parameter or a looser jq filter could widen what
  // counts. No status=success in the query: GitHub's status filter lists a run only minutes after
  // it passed, so the script reads each run's commit, event and conclusion itself.
  it("asks for this commit's CI runs that a push started and counts the ones that passed", () => {
    expect(tagged({}).status).toBe(0);
    expect(ghCalls()).toEqual([
      `api repos/owner/repo/actions/workflows/ci.yml/runs?head_sha=${SHA}&event=push&per_page=100 --jq [.workflow_runs[] | select(.head_sha == "${SHA}" and .event == "push" and .status == "completed" and .conclusion == "success")] | length`,
    ]);
  });
  it.each(["0", "", "08", "-1", "1 2", "null"])("refuses when the count of passing CI runs is %j", (count) => {
    const r = tagged({ FAKE_GH_COUNT: count });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("no successful push run");
  });
  it("refuses, with its own message, when GitHub cannot be asked", () => {
    const r = tagged({ FAKE_GH_FAIL: "1" });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("Could not ask GitHub");
    expect(r.stderr).not.toContain("no successful push run");
  });
  // GitHub ignores an empty head_sha and counts every successful run, and anything after the SHA
  // would ride into the query.
  it.each(["", "abc123", SHA.slice(0, 39), `${SHA}&status=completed`, SHA.toUpperCase()])("refuses the commit %j without asking GitHub", (sha) => {
    const r = tagged({ GITHUB_SHA: sha });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("not a full commit SHA");
    expect(ghCalls()).toEqual([]);
  });
  it.each(["DOCS_OPERATOR_NAME", "DOCS_CONTACT_EMAIL", "DOCS_GOVERNING_LAW", "DOCS_DATA_LOCATION", "DOCS_DATA_SERVICES", "DOCS_SMTP_PROVIDER", "DOCS_LEGAL_EFFECTIVE_DATE"])("refuses a release when %s is blank, and names it", (name) => {
    const r = tagged({ [name]: " " });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain(`${name} is not set`);
    expect(ghCalls()).toEqual([]);
  });
  it("refuses a release with payments on when the privacy page does not list stripe", () => {
    const r = tagged({ PAYMENTS_ENABLED: "true", DOCS_DATA_SERVICES: "supabase" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("stripe");
    expect(tagged({ PAYMENTS_ENABLED: "true", DOCS_DATA_SERVICES: "supabase, stripe" }).status).toBe(0);
    // Only the exact string "true" turns payments on, as in the app.
    expect(tagged({ PAYMENTS_ENABLED: "TRUE", DOCS_DATA_SERVICES: "supabase" }).status).toBe(0);
  });
  it("accepts a blank SMTP provider when smtp is not listed", () => {
    expect(tagged({ DOCS_DATA_SERVICES: "supabase", DOCS_SMTP_PROVIDER: "" }).status).toBe(0);
    expect(ghCalls()).not.toEqual([]);
  });
  it("requires the SMTP provider when smtp is one of the listed services, spaces around it", () => {
    const r = tagged({ DOCS_DATA_SERVICES: "supabase, smtp ", DOCS_SMTP_PROVIDER: "" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("DOCS_SMTP_PROVIDER is not set");
  });
  // The docs build's scrub layer is cached without the secret in its key, so a build alone
  // cannot be trusted to refuse a missing denylist: this check must.
  it.each(["false", "", "TRUE"])("refuses a release without the scrub denylist secret (HAS_SCRUB_DENYLIST=%j)", (has) => {
    const r = tagged({ HAS_SCRUB_DENYLIST: has });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("DOCS_SCRUB_DENYLIST");
    expect(ghCalls()).toEqual([]);
  });
  it("asks GitHub only after the tag and app URL checks pass", () => {
    release("v1.2.3", "https://app.example.com", "branch");
    release("v1.2", "https://app.example.com");
    release("v1.2.3", "");
    expect(ghCalls()).toEqual([]);
  });
});

describe("release-image.yml", () => {
  const wf = read(".github/workflows/release-image.yml");
  it("is triggered by version tags and never by a branch", () => {
    expect(triggerBlock(wf, "push")).toContain('"v[0-9]+.[0-9]+.[0-9]+"');
    expect(triggerBlock(wf, "push")).not.toMatch(/branches:/);
  });
  it("hands the release check the ref's name and type from the run, not a fixed value", () => {
    expect(wf.match(/^\s*#?\s*REF_NAME: .*$/gm)?.map((l) => l.trim())).toEqual(["REF_NAME: ${{ github.ref_name }}"]);
    expect(wf.match(/^\s*#?\s*REF_TYPE: .*$/gm)?.map((l) => l.trim())).toEqual(["REF_TYPE: ${{ github.ref_type }}"]);
  });
  it("lets nothing skip the release check or ignore its failure", () => {
    expect(wf).toContain('run: bash .github/scripts/check-release.sh >> "$GITHUB_OUTPUT"\n');
    expect(wf).not.toMatch(/continue-on-error|^\s+if:/m);
  });
  it("runs the release check before logging in or building", () => {
    const check = wf.indexOf(".github/scripts/check-release.sh");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(wf.indexOf("docker/login-action"));
    expect(check).toBeLessThan(wf.indexOf("docker/build-push-action"));
  });
  it("names no repository", () => {
    expect(wf).toContain("GITHUB_REPOSITORY");
    expect(wf).not.toMatch(/ghcr\.io\/[a-z0-9]/);
  });
  it("builds for amd64 with provenance and an SBOM, and never cancels", () => {
    expect(wf).toMatch(/platforms: linux\/amd64/);
    expect(wf).toMatch(/provenance: mode=max/);
    expect(wf).toMatch(/sbom: true/);
    expect(wf).toMatch(/cancel-in-progress: false/);
  });
  it("also publishes the migrate target, as its own image", () => {
    expect(wf).toMatch(/target: migrate/);
    expect(wf).toContain("MIGRATE_IMAGE=ghcr.io/${GITHUB_REPOSITORY,,}-migrate");
    expect(wf).toContain("${{ env.MIGRATE_IMAGE }}:${{ steps.release.outputs.version }}");
  });
  it("asks for no permission beyond pushing the package and reading CI runs", () => {
    expect(wf).not.toMatch(/id-token: write|attestations: write/);
    expect(wf.match(/^\s+[a-z-]+: (read|write)\b/gm)?.map((l) => l.trim()).sort()).toEqual(
      ["actions: read", "contents: read", "contents: read", "packages: write"],
    );
  });
  it("gives the release check the run's own token, and no other step", () => {
    expect(wf.match(/^\s*#?\s*GH_TOKEN: .*$/gm)?.map((l) => l.trim().replace(/ #.*$/, ""))).toEqual(["GH_TOKEN: ${{ github.token }}"]);
    // In the check's own env block, not hoisted to the job or the workflow.
    expect(wf).toContain("          APP_URL: ${{ vars.NEXT_PUBLIC_APP_URL }}\n          GH_TOKEN: ${{ github.token }}");
    const check = wf.slice(wf.indexOf("          APP_URL:"), wf.indexOf("        run: bash .github/scripts/check-release.sh"));
    expect(check.split("\n").slice(2).filter(Boolean).map((l) => l.trim().split(":")[0])).toEqual([
      "DOCS_OPERATOR_NAME", "DOCS_CONTACT_EMAIL", "DOCS_GOVERNING_LAW", "DOCS_DATA_LOCATION",
      "DOCS_DATA_SERVICES", "DOCS_SMTP_PROVIDER", "DOCS_LEGAL_EFFECTIVE_DATE", "HAS_SCRUB_DENYLIST",
      "PAYMENTS_ENABLED",
    ]);
    expect(check).toContain("HAS_SCRUB_DENYLIST: ${{ secrets.DOCS_SCRUB_DENYLIST != '' }}");
  });
  const docsStep = () => wf.slice(wf.indexOf("        id: docs\n"), wf.indexOf("      - name:", wf.indexOf("        id: docs\n")));
  it("also publishes the docs image, from full history, with the real denylist", () => {
    expect(wf).toMatch(/^\s+fetch-depth: 0$/m);
    expect(wf).toContain("DOCS_IMAGE=ghcr.io/${GITHUB_REPOSITORY,,}-docs");
    const step = docsStep();
    expect(step).toContain("file: ./.deploy/docs/Dockerfile");
    expect(step).toContain("gitdir=.git");
    expect(step).toContain("secret-envs: scrub_denylist=SCRUB_DENYLIST");
    expect(step.match(/^.*SCRUB_DENYLIST: .*$/gm)?.map((l) => l.trim())).toEqual(["SCRUB_DENYLIST: ${{ secrets.DOCS_SCRUB_DENYLIST }}"]);
    expect(step).toContain("DOCS_SMTP_PROVIDER=${{ vars.DOCS_SMTP_PROVIDER }}");
    expect(step).toContain("${{ env.DOCS_IMAGE }}:${{ steps.release.outputs.version }}");
    // build-push-action's secrets: input splits id=value per line, which breaks a multi-line list.
    expect(wf).not.toMatch(/^\s+secrets:/m);
  });
  // BuildKit leaves secrets out of the cache key: a cached scrub layer would pass a release whose
  // denylist changed (or vanished) without scanning the pages against it.
  it("builds the docs image without the layer cache, so the scrub always reruns", () => {
    const step = docsStep();
    expect(step).toMatch(/^\s+no-cache: true$/m);
    expect(step).not.toMatch(/cache-from|cache-to/);
  });
  it("builds the docs image before it pushes web or migrate", () => {
    expect(wf.indexOf("file: ./.deploy/docs/Dockerfile")).toBeGreaterThan(-1);
    expect(wf.indexOf("file: ./.deploy/docs/Dockerfile")).toBeLessThan(wf.indexOf("file: ./.deploy/web/Dockerfile"));
  });
});

describe("trigger-deploy.yml", () => {
  const wf = read(".github/workflows/trigger-deploy.yml");
  it("is manual only", () => {
    expect(wf).toMatch(/workflow_dispatch:/);
    expect(wf).not.toMatch(/^\s+push:/m);
  });
  it("pins the CLI to the SDK version in packages/triggers", () => {
    const pkg = JSON.parse(read("packages/triggers/package.json")) as { dependencies: Record<string, string> };
    // An exact version: with a range the lockfile can resolve a newer SDK than the CLI pinned here.
    const sdk = pkg.dependencies["@trigger.dev/sdk"] ?? "";
    expect(sdk).toMatch(/^\d+\.\d+\.\d+$/);
    expect(wf).toContain(`pnpm dlx "trigger.dev@${sdk}"`);
    expect(wf).not.toContain("trigger.dev@latest");
  });
  it("takes the instance and project from configuration", () => {
    expect(wf).toContain("vars.TRIGGER_PROJECT_REF");
    expect(wf).toContain("vars.TRIGGER_API_URL");
    expect(wf).toContain("secrets.TRIGGER_ACCESS_TOKEN");
    expect(wf).not.toMatch(/proj_[a-z0-9]{8,}/);
  });
  it("can log in to a self-hosted instance's registry, and only then", () => {
    expect(wf).toContain("vars.TRIGGER_REGISTRY != ''");
    expect(wf).toContain("secrets.TRIGGER_REGISTRY_PASSWORD");
  });
});

describe("ci.yml path filters", () => {
  const ci = read(".github/workflows/ci.yml");
  it("ignores exactly the documented paths on push", () => expect(ignoredPaths(ci).sort()).toEqual([...IGNORED].sort()));
  it("gives the classifier the same list", () => {
    // Only lines indented deeper than the key belong to its block.
    const block = ci.match(/^( +)DOCS_ONLY_PATHS: \|\n((?:\1 +.+\n)+)/m)?.[2] ?? "";
    expect(block.split("\n").map((l) => l.trim()).filter(Boolean).sort()).toEqual([...IGNORED].sort());
  });
  it("uses only the two pattern forms the classifier supports", () => {
    expect(IGNORED.filter((e) => !/^[\w./-]+(\/\*\*)?$/.test(e))).toEqual([]);
  });
  it("does not filter pull requests at the trigger", () => {
    expect(triggerBlock(ci, "pull_request")).not.toMatch(/paths(-ignore)?:/);
  });
  it("has one always-run aggregate job that calls the script", () => {
    expect(ci).toMatch(/name: ["']?✅ Required checks passed/);
    expect(ci).toMatch(/if: always\(\)/);
    expect(ci).toContain(".github/scripts/required-checks.sh");
    expect(ci).toContain(".github/scripts/classify-changes.sh");
  });
  it("keeps the literal Node pin", () => expect(ci).toMatch(/NODE_VERSION: "26\.13\.1"/));
  it("builds the docs image without pushing it", () => {
    const start = ci.indexOf("\n  docs-image:\n");
    expect(start).toBeGreaterThan(-1);
    const job = ci.slice(start, ci.indexOf("\n  required:\n"));
    expect(job).toMatch(/^\s+push: false$/m);
    expect(job).toMatch(/^\s+fetch-depth: 0$/m);
    expect(job).toContain("file: ./.deploy/docs/Dockerfile");
    expect(job).toContain("secret-envs: scrub_denylist=SCRUB_DENYLIST");
    // A fork's pull request has no secrets, so the scrub runs its regex rules on a placeholder.
    expect(job).toMatch(/SCRUB_DENYLIST: \$\{\{ secrets\.DOCS_SCRUB_DENYLIST \|\| '[^']+' \}\}/);
    expect(ci).toMatch(/needs: \[changes, fork-history, lint-typecheck, unit-tests, e2e-tests, docs-image\]/);
    expect(ci).toContain("docs-image=${{ needs.docs-image.result }}");
  });
});

describe("the Claude workflows", () => {
  it("the review still runs only for the temp branch", () => {
    expect(triggerBlock(read(".github/workflows/claude-code-review.yml"), "pull_request")).toMatch(/branches:\s*\[temp\]/);
  });
  it.each(["claude.yml", "claude-code-review.yml"])("%s skips its work without the token", (file) => {
    const wf = read(`.github/workflows/${file}`);
    expect(wf).toContain("steps.guard.outputs.enabled == 'true'");
  });
  it("REWORKED covers every workflow", () => expect([...REWORKED].sort()).toEqual(KEPT));
});

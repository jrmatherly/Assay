"use client";

import { APP_NAME } from "@ever-hust/utils";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Mail, Loader2, ChevronDown, ShieldCheck, ExternalLink } from "lucide-react";
import { Card, CardContent } from "@ever-hust/ui/card";
import { Button } from "@ever-hust/ui/button";
import { Input } from "@ever-hust/ui/input";
import { toast } from "sonner";
import { YAHOO_MAIL_DOMAIN } from "@/lib/mail-domains";

interface ConnectBody {
  email: string;
  password: string;
  username?: string;
  imapHost?: string;
  imapPort?: number;
  smtpHost?: string;
  smtpPort?: number;
}

const PROVIDER_HELP: { match: RegExp; label: string; href: string; note: string }[] = [
  { match: /^(gmail|googlemail)\.com$/, label: "Gmail app password", href: "https://myaccount.google.com/apppasswords", note: "Enable 2-Step Verification, then create an app password (servers auto-detected)." },
  { match: /^(outlook|hotmail|live)\.com$/, label: "Outlook app password", href: "https://account.microsoft.com/security", note: "Enable 2-step verification, then add an app password." },
  { match: YAHOO_MAIL_DOMAIN, label: "Yahoo app password", href: "https://login.yahoo.com/account/security", note: "Generate an app password under Account Security." },
  { match: /^aol\.com$/, label: "AOL app password", href: "https://help.aol.com/articles/create-and-manage-app-password", note: "Generate an app password on your AOL Account Security page." },
  { match: /^fastmail\.(com|fm)$/, label: "Fastmail app password", href: "https://www.fastmail.help/hc/en-us/articles/360058752854-App-passwords", note: "Create an app password in Fastmail's settings (not on the Basic plan)." },
  { match: /^(icloud|me)\.com$/, label: "iCloud app-specific password", href: "https://account.apple.com/", note: "Create an app-specific password at appleid (Sign-In & Security)." },
];

export function InboxConnect({ gmailOAuth, onConnected }: { gmailOAuth: boolean; onConnected: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [username, setUsername] = useState("");
  const [imapHost, setImapHost] = useState("");
  const [imapPort, setImapPort] = useState("");
  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState("");

  const domain = email.split("@")[1]?.trim().toLowerCase() ?? "";
  const help = PROVIDER_HELP.find((p) => p.match.test(domain));

  const connect = useMutation({
    mutationFn: async () => {
      const body: ConnectBody = { email: email.trim(), password };
      if (showAdvanced) {
        if (username.trim()) body.username = username.trim();
        if (imapHost.trim()) body.imapHost = imapHost.trim();
        if (imapPort.trim()) body.imapPort = Number(imapPort);
        if (smtpHost.trim()) body.smtpHost = smtpHost.trim();
        if (smtpPort.trim()) body.smtpPort = Number(smtpPort);
      }
      const res = await fetch("/api/inbox/account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((json as { error?: string }).error ?? "Could not connect");
      return json;
    },
    onSuccess: () => {
      toast.success("Mailbox connected");
      onConnected();
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Could not connect"),
  });

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <Card>
        <CardContent className="p-6">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Mail className="h-5 w-5" aria-hidden="true" />
            Connect your email
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Connect an <span className="font-medium">existing</span> email account so {APP_NAME} can show
            mail about your job search and send your replies. {APP_NAME} reads the sender and subject of
            new mail. It downloads a message only when its sender or reply-to address is a hiring,
            scheduling or document-signing service or a company you applied to or saved, when its sender or subject names one
            of those companies, or when it is a LinkedIn or Indeed application or InMail notice. When this site has an AI provider set up, it keeps the
            message only when the AI labels it as about your job search. Without one, it keeps every
            message it downloads. It keeps nothing from your other mail. When you connect, {APP_NAME}
            looks at the 500 newest messages from the last 180 days. It does not read older mail. Most
            mailboxes with IMAP and SMTP work, including an address on your own domain (not Microsoft 365, which
            refuses app-password logins). We recommend a dedicated
            address just for your job search.
          </p>

          {gmailOAuth && (
            <div className="mt-5">
              <Button variant="outline" className="w-full" asChild>
                <a href="/api/inbox/oauth/google/start">Connect with Google</a>
              </Button>
              <div className="my-3 flex items-center gap-3 text-xs text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                or connect with an app password
                <span className="h-px flex-1 bg-border" />
              </div>
            </div>
          )}

          <div className="mt-5 space-y-3">
            <div>
              <label className="text-sm font-medium" htmlFor="inbox-email">Email address</label>
              <Input
                id="inbox-email"
                type="email"
                autoComplete="off"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-sm font-medium" htmlFor="inbox-pass">App password</label>
              <Input
                id="inbox-pass"
                type="password"
                autoComplete="off"
                placeholder="App-specific password (not your login password)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1"
              />
              {help && (
                <a
                  href={help.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex items-center gap-1 text-xs text-primary hover:underline"
                >
                  Create a {help.label} <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
              {!help && domain.includes(".") && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Your own domain? If iCloud or Google Workspace hosts its mail, the servers are found
                  automatically: create the app password with that provider. On iCloud, if the login
                  fails, enter your @icloud.com address as the username under Advanced. Another host:
                  enter its servers under Advanced.
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAdvanced ? "rotate-180" : ""}`} aria-hidden="true" />
              Advanced (custom IMAP/SMTP server)
            </button>
            {showAdvanced && (
              <div className="space-y-3">
                <Input
                  aria-label="Login username"
                  autoComplete="off"
                  placeholder="Login username (optional)"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
                <div className="grid grid-cols-[1fr_6rem] gap-3">
                  <Input aria-label="IMAP host" placeholder="IMAP host" value={imapHost} onChange={(e) => setImapHost(e.target.value)} />
                  <Input aria-label="IMAP port" type="number" min={1} max={65535} placeholder="Port" value={imapPort} onChange={(e) => setImapPort(e.target.value)} />
                  <Input aria-label="SMTP host" placeholder="SMTP host" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} />
                  <Input aria-label="SMTP port" type="number" min={1} max={65535} placeholder="Port" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} />
                </div>
                <p className="text-xs text-muted-foreground">
                  For example imap.example.com and smtp.example.com. Leave a field empty to use the
                  detected or default value. Ports 993 and 465 use TLS; 143 and 587 upgrade with STARTTLS.
                </p>
              </div>
            )}

            <Button
              onClick={() => connect.mutate()}
              disabled={connect.isPending || !email.includes("@") || !password}
            >
              {connect.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Connect mailbox
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-6">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            How it works &amp; setup
          </h3>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
            <li>Pick (or create) an email for your job search — a dedicated address keeps things tidy.</li>
            <li>Turn on 2-step verification with your provider, then create an <span className="font-medium">app password</span> (Gmail, Outlook, Yahoo and iCloud are detected, and so is your own domain on iCloud or Google Workspace).</li>
            <li>Enter your email + that app password above and click Connect. We verify it before saving.</li>
            <li>{APP_NAME} checks new mail over IMAP and sends from your account over SMTP. The text of a downloaded message may go to the AI provider this site uses, to label it. Job mail is deleted 180 days after it reaches your mailbox, and mail linked to an application you still have open is kept until that application closes. Replies you send from {APP_NAME} are kept until you disconnect, and a copy is saved in your mailbox&apos;s Sent folder (Gmail and Outlook file it themselves). Your password is encrypted at rest. Disconnect anytime to delete the stored mail.</li>
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}

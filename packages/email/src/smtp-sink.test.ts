/**
 * The SMTP adapter with the REAL nodemailer, against a local SMTP sink.
 *
 * smtp.test.ts feeds classifySmtpError hand-built error objects. This file checks that the
 * installed nodemailer really emits the responseCode, permanent and code values that table
 * assumes, so a nodemailer bump that changes them fails here.
 */
import { createServer, type Server, type Socket } from "node:net";

// The real module. ts-jest compiles `import nodemailer from "nodemailer"` without
// esModuleInterop, so the CommonJS export is handed over as the default export here.
jest.mock("nodemailer", () => ({ __esModule: true, default: jest.requireActual("nodemailer") }));

import { createSmtpClient, type SmtpConfig } from "./smtp";

type SinkSession = { mailFrom?: string; rcptTo: string[]; data: string };
type Sink = { port: number; sessions: SinkSession[]; close: () => Promise<void> };

/** A minimal ESMTP server: no AUTH, no STARTTLS, every message kept. */
function startSink(opts: { dataReply?: string; destroyOnDataEnd?: boolean } = {}): Promise<Sink> {
  const sessions: SinkSession[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    const s: SinkSession = { rcptTo: [], data: "" };
    sessions.push(s);
    let buffer = "";
    let inData = false;
    const reply = (line: string) => socket.write(`${line}\r\n`);
    socket.setEncoding("utf8");
    reply("220 sink.test ESMTP");
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let end: number;
      while ((end = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (inData) {
          if (line === ".") {
            inData = false;
            if (opts.destroyOnDataEnd) {
              socket.destroy();
              return;
            }
            reply(opts.dataReply ?? "250 2.0.0 queued");
          } else {
            s.data += `${line.startsWith("..") ? line.slice(1) : line}\n`;
          }
          continue;
        }
        const cmd = line.toUpperCase();
        if (cmd.startsWith("EHLO")) socket.write("250-sink.test\r\n250 8BITMIME\r\n");
        else if (cmd.startsWith("MAIL FROM:")) {
          s.mailFrom = line.slice(10);
          reply("250 2.1.0 OK");
        } else if (cmd.startsWith("RCPT TO:")) {
          s.rcptTo.push(line.slice(8));
          reply("250 2.1.5 OK");
        } else if (cmd === "DATA") {
          inData = true;
          reply("354 End data with <CR><LF>.<CR><LF>");
        } else if (cmd === "QUIT") {
          reply("221 2.0.0 Bye");
          socket.end();
        } else if (cmd === "RSET" || cmd === "NOOP") reply("250 2.0.0 OK");
        else reply("502 5.5.2 Command not implemented");
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({
        port: typeof address === "object" && address ? address.port : 0,
        sessions,
        close: () =>
          new Promise<void>((done) => {
            for (const socket of sockets) socket.destroy();
            if (!server.listening) return done();
            server.close(() => done());
          }),
      });
    });
  });
}

const payload = { from: "alerts@hust.test", to: "user@example.test", subject: "S", html: "<p>hi</p>" };
const KEY = "job-alert/1/first/1";
const HEADER = { idempotencyHeader: "Idempotency-Key" };

describe("SMTP adapter with the real nodemailer against a local SMTP sink", () => {
  const sinks: Sink[] = [];
  const sink = async (opts?: Parameters<typeof startSink>[0]) => {
    const s = await startSink(opts);
    sinks.push(s);
    return s;
  };
  const send = (s: Sink, extra: Partial<SmtpConfig> = {}, key?: string) =>
    createSmtpClient({ host: "127.0.0.1", port: s.port, secure: false, ...extra }).emails.send(
      payload,
      key === undefined ? undefined : { idempotencyKey: key },
    ) as unknown as Promise<{ data: { id: string } | null; error: { name: string; statusCode: number } | null }>;

  afterEach(async () => {
    await Promise.all(sinks.splice(0).map((s) => s.close()));
  });

  it("an accepted message returns the Message-ID nodemailer wrote", async () => {
    const s = await sink();
    const { data, error } = await send(s);
    expect(error).toBeNull();
    expect(data!.id).toMatch(/^<.+@.+>$/);
    expect(s.sessions[0]!.mailFrom).toContain("alerts@hust.test");
    expect(s.sessions[0]!.rcptTo.join()).toContain("user@example.test");
  });

  it("sends the idempotency key in the configured header", async () => {
    const s = await sink();
    const { error } = await send(s, HEADER, KEY);
    expect(error).toBeNull();
    expect(s.sessions[0]!.data).toMatch(/^Idempotency-Key: job-alert\/1\/first\/1$/m);
  });

  it("leaves the key out of the message when no header is configured", async () => {
    const s = await sink();
    const { error } = await send(s, {}, KEY);
    expect(error).toBeNull();
    expect(s.sessions[0]!.data).not.toContain(KEY);
  });

  it("a 550 'already been used' idempotency reply is invalid_idempotent_request", async () => {
    const s = await sink({
      dataReply: "550 5.7.0 This idempotency key has already been used on a request with a different payload.",
    });
    const { error } = await send(s, HEADER, KEY);
    expect(error).toMatchObject({ name: "invalid_idempotent_request", statusCode: 409 });
  });

  it("a 451 'being processed' idempotency reply is concurrent_idempotent_requests", async () => {
    const s = await sink({
      dataReply: "451 4.7.0 Another request with the same idempotency key is currently being processed.",
    });
    const { error } = await send(s, HEADER, KEY);
    expect(error).toMatchObject({ name: "concurrent_idempotent_requests" });
  });

  it("a 5xx reply is smtp_rejected", async () => {
    const s = await sink({ dataReply: "550 5.7.1 Relaying denied" });
    const { error } = await send(s);
    expect(error).toMatchObject({ name: "smtp_rejected", statusCode: 422 });
  });

  it("a 4xx reply is smtp_deferred", async () => {
    const s = await sink({ dataReply: "451 4.3.0 Try again later" });
    const { error } = await send(s);
    expect(error).toMatchObject({ name: "smtp_deferred", statusCode: 503 });
  });

  it("a refused connection is smtp_unreachable", async () => {
    const s = await sink();
    await s.close();
    const { error } = await send(s);
    expect(error).toMatchObject({ name: "smtp_unreachable", statusCode: 503 });
  });

  it("a connection lost after the message was sent is smtp_unknown, never retried", async () => {
    const s = await sink({ destroyOnDataEnd: true });
    const { error } = await send(s);
    expect(error).toMatchObject({ name: "smtp_unknown", statusCode: 422 });
  });
});

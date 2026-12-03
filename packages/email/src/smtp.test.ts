import { classifySmtpError, createSmtpClient, readSmtpConfig, type SmtpConfig } from "./smtp";

const r = (code: number, text: string) => ({ responseCode: code, response: text, permanent: code >= 500 && code !== 503 });

const REPLAY_550 = "550 5.7.0 This idempotency key has already been used on a request with a different payload.";

describe("readSmtpConfig", () => {
  it("reads host, port, security and login", () => {
    expect(readSmtpConfig({ SMTP_HOST: "mail.internal" })).toEqual({ host: "mail.internal", port: 587, secure: false });
    expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_PORT: "465" })).toMatchObject({ port: 465, secure: true });
    expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_PORT: "465", SMTP_SECURE: "false" })).toMatchObject({ secure: false });
    expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_SECURE: "true" })).toMatchObject({ port: 587, secure: true });
    expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_SECURE: "TRUE" })).toMatchObject({ secure: true });
    expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_USER: "u", SMTP_PASSWORD: "p" }).auth).toEqual({ user: "u", pass: "p" });
    expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_USER: "u" }).auth).toEqual({ user: "u", pass: "" });
  });

  it("reads and validates the idempotency header name", () => {
    expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_IDEMPOTENCY_HEADER: " Idempotency-Key " }).idempotencyHeader).toBe("Idempotency-Key");
    for (const bad of ["Idempotency Key", "X-Key:", "Clé", "X\nY"]) {
      expect(() => readSmtpConfig({ SMTP_HOST: "h", SMTP_IDEMPOTENCY_HEADER: bad })).toThrow("SMTP_IDEMPOTENCY_HEADER");
    }
    expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_IDEMPOTENCY_HEADER: "  " }).idempotencyHeader).toBeUndefined();
  });

  it("rejects a missing host, a bad port and a bad SMTP_SECURE", () => {
    expect(() => readSmtpConfig({})).toThrow("SMTP_HOST");
    for (const bad of ["smtp", "70000", "0", "25.5"]) {
      expect(() => readSmtpConfig({ SMTP_HOST: "h", SMTP_PORT: bad })).toThrow("SMTP_PORT");
    }
    expect(() => readSmtpConfig({ SMTP_HOST: "  " })).toThrow("SMTP_HOST");
    expect(() => readSmtpConfig({ SMTP_HOST: "h", SMTP_SECURE: "yes" })).toThrow("SMTP_SECURE");
  });

  it("treats blank variables as unset", () => {
    expect(readSmtpConfig({ SMTP_HOST: "h", SMTP_PORT: "", SMTP_SECURE: " ", SMTP_USER: "", SMTP_PASSWORD: "" })).toEqual({ host: "h", port: 587, secure: false });
  });
});

describe("classifySmtpError", () => {
  const cases: [unknown, boolean, string, number][] = [
    [r(550, REPLAY_550), true, "invalid_idempotent_request", 409],
    [r(451, "451 4.7.0 Another request with the same idempotency key is currently being processed."), true, "concurrent_idempotent_requests", 409],
    [r(550, "550 5.7.0 This idempotency key has already been used"), false, "smtp_rejected", 422],
    [r(451, "451 4.7.0 Another request with the same idempotency key"), false, "smtp_deferred", 503],
    // A reply that mentions idempotency but is not one of the two documented ones is an ordinary reply.
    [r(550, "550 5.7.0 Invalid idempotency key"), true, "smtp_rejected", 422],
    [r(451, "451 4.7.0 Idempotency service unavailable"), true, "smtp_deferred", 503],
    [r(550, "550 5.7.1 Relaying denied"), true, "smtp_rejected", 422],
    [r(535, "535 5.7.8 Authentication failed"), false, "smtp_rejected", 422],
    [r(451, "451 4.3.0 Try again later"), true, "smtp_deferred", 503],
    [r(503, "503 Bad sequence"), false, "smtp_deferred", 503],
    [{ code: "EDNS" }, false, "smtp_unreachable", 503],
    [{ code: "ESOCKET", originalCode: "ECONNREFUSED" }, false, "smtp_unreachable", 503],
    [{ code: "ESOCKET", originalCode: "ENOTFOUND" }, false, "smtp_unreachable", 503],
    [{ code: "ESOCKET", originalCode: "EHOSTUNREACH" }, false, "smtp_unreachable", 503],
    [{ code: "ESOCKET", originalCode: "ENETUNREACH" }, false, "smtp_unreachable", 503],
    [{ code: "ESOCKET", originalCode: "EAI_AGAIN" }, false, "smtp_unreachable", 503],
    [{ code: "ESOCKET", originalCode: "ECONNRESET" }, false, "smtp_unknown", 422],
    [{ code: "ECONNECTION" }, false, "smtp_unknown", 422],
    [{ code: "ETIMEDOUT", timeoutType: "CONNECT_TIMEOUT" }, false, "smtp_unreachable", 503],
    [{ code: "ETIMEDOUT", timeoutType: "GREETING_TIMEOUT" }, false, "smtp_unreachable", 503],
    [{ code: "ETIMEDOUT", timeoutType: "UPGRADE_TIMEOUT" }, false, "smtp_unreachable", 503],
    [{ code: "ETIMEDOUT", timeoutType: "SOCKET_TIMEOUT" }, false, "smtp_unknown", 422],
    [{ code: "ESOCKET" }, false, "smtp_unknown", 422],
    [new Error("boom"), false, "smtp_unknown", 422],
    ["a string", false, "smtp_unknown", 422],
  ];

  it.each(cases)("%j (key header sent: %s) is %s %d", (err, keyHeaderSent, name, statusCode) => {
    expect(classifySmtpError(err, keyHeaderSent)).toMatchObject({ name, statusCode });
  });

  it("keeps the error's message", () => {
    expect(classifySmtpError(new Error("boom"), false).message).toBe("boom");
  });
});

describe("createSmtpClient", () => {
  const payload = { from: "alerts@hust.so", to: "user@example.com", subject: "Hi", html: "<p>Hi</p>" };
  const base: SmtpConfig = { host: "mail.internal", port: 587, secure: false };

  function setup(config: SmtpConfig = base) {
    const sendMail = jest.fn().mockResolvedValue({ messageId: "<abc@h>" });
    const createTransport = jest.fn().mockReturnValue({ sendMail });
    const client = createSmtpClient(config, createTransport as never);
    return { client, sendMail, createTransport };
  }

  it("passes the fixed timeouts and no auth when none is configured", async () => {
    const { client, createTransport } = setup();
    await client.emails.send(payload);
    expect(createTransport).toHaveBeenCalledWith({
      host: "mail.internal", port: 587, secure: false,
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 30000,
    });
  });

  it("passes auth when configured", async () => {
    const auth = { user: "u", pass: "p" };
    const { client, createTransport } = setup({ ...base, auth });
    await client.emails.send(payload);
    expect(createTransport).toHaveBeenCalledWith({
      host: "mail.internal", port: 587, secure: false, auth,
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 30000,
    });
  });

  it("answers an accepted send with the Message-ID and adds no headers", async () => {
    const { client, sendMail } = setup();
    await expect(client.emails.send(payload)).resolves.toEqual({ data: { id: "<abc@h>" }, error: null });
    expect(sendMail).toHaveBeenCalledWith(payload);
    expect(sendMail.mock.calls[0][0]).not.toHaveProperty("headers");
  });

  it("adds no header for a key when no header name is configured", async () => {
    const { client, sendMail } = setup();
    await client.emails.send(payload, { idempotencyKey: "job-alert/1/first/1" });
    expect(sendMail.mock.calls[0][0]).not.toHaveProperty("headers");
  });

  it("sends the key in the configured header", async () => {
    const { client, sendMail } = setup({ ...base, idempotencyHeader: "Idempotency-Key" });
    await client.emails.send(payload, { idempotencyKey: "job-alert/1/first/1" });
    expect(sendMail).toHaveBeenCalledWith({ ...payload, headers: { "Idempotency-Key": "job-alert/1/first/1" } });
  });

  it.each(["has space", "line\nbreak", "x".repeat(256)])("leaves out a key that is not header-safe (%j) and still sends", async (key) => {
    const { client, sendMail } = setup({ ...base, idempotencyHeader: "Idempotency-Key" });
    await expect(client.emails.send(payload, { idempotencyKey: key })).resolves.toMatchObject({ error: null });
    expect(sendMail.mock.calls[0][0]).not.toHaveProperty("headers");
  });

  it("answers a failure as { data: null, error } instead of rejecting", async () => {
    const { client, sendMail } = setup();
    sendMail.mockRejectedValueOnce(r(451, "451 4.3.0 Try again later"));
    await expect(client.emails.send(payload)).resolves.toEqual({
      data: null,
      error: { name: "smtp_deferred", statusCode: 503, message: expect.any(String) },
    });
  });

  it("reads a replay reply as a replay only when the key header was sent", async () => {
    const withHeader = setup({ ...base, idempotencyHeader: "Idempotency-Key" });
    withHeader.sendMail.mockRejectedValueOnce(r(550, REPLAY_550));
    const sent = await withHeader.client.emails.send(payload, { idempotencyKey: "k1" });
    expect(sent.error?.name).toBe("invalid_idempotent_request");

    const noKey = setup({ ...base, idempotencyHeader: "Idempotency-Key" });
    noKey.sendMail.mockRejectedValueOnce(r(550, REPLAY_550));
    const plain = await noKey.client.emails.send(payload);
    expect(plain.error?.name).toBe("smtp_rejected");
  });

  it("creates the transport once across sends", async () => {
    const { client, createTransport } = setup();
    await client.emails.send(payload);
    await client.emails.send(payload);
    expect(createTransport).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ ...payload, text: "hi" }, "text"],
    [{ ...payload, react: {} }, "react"],
  ])("refuses a payload with a field it cannot send (%#)", async (extra, field) => {
    const { client, sendMail } = setup();
    await expect(client.emails.send(extra as never)).resolves.toEqual({
      data: null,
      error: { name: "smtp_unsupported_field", statusCode: 422, message: expect.stringContaining(field) },
    });
    expect(sendMail).not.toHaveBeenCalled();
  });
});

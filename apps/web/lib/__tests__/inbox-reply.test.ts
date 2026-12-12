import { replyTarget } from "../inbox-reply";

type Msg = Parameters<typeof replyTarget>[0]["messages"][number];

const inbound = (over: Partial<Msg> = {}): Msg => ({
  id: 1,
  direction: "inbound",
  fromAddr: "no-reply@ats.example",
  replyTo: null,
  toAddrs: "me@example.com",
  ...over,
});

describe("replyTarget", () => {
  it("answers the newest inbound message's Reply-To, not its From", () => {
    const t = { subject: "Hi", messages: [inbound({ id: 4, replyTo: "Jobs <jobs@acme.example>" })] };
    expect(replyTarget(t)).toEqual({ to: "jobs@acme.example", subject: "Re: Hi", replyToMessageId: 4 });
  });

  it("answers the From address when there is no Reply-To", () => {
    const t = { subject: "Hi", messages: [inbound({ fromAddr: "Ann <ann@acme.example>" })] };
    expect(replyTarget(t).to).toBe("ann@acme.example");
  });

  it("picks the newest inbound message over a later outbound one", () => {
    const t = {
      subject: "Hi",
      messages: [
        inbound({ id: 1, fromAddr: "old@acme.example" }),
        inbound({ id: 2, fromAddr: "new@acme.example" }),
        { id: 3, direction: "outbound" as const, fromAddr: "me@example.com", replyTo: null, toAddrs: "new@acme.example" },
      ],
    };
    expect(replyTarget(t)).toMatchObject({ to: "new@acme.example", replyToMessageId: 2 });
  });

  it("follows up on a thread of only outbound mail to its recipient", () => {
    const t = {
      subject: "Hi",
      messages: [{ id: 9, direction: "outbound" as const, fromAddr: "me@example.com", replyTo: null, toAddrs: "r@acme.example" }],
    };
    expect(replyTarget(t)).toEqual({ to: "r@acme.example", subject: "Re: Hi", replyToMessageId: 9 });
  });

  it("keeps one Re: prefix", () => {
    expect(replyTarget({ subject: "Re: Hi", messages: [inbound()] }).subject).toBe("Re: Hi");
    expect(replyTarget({ subject: "Hi", messages: [inbound()] }).subject).toBe("Re: Hi");
  });
});

// Cloudflare Workers refuses its built-in fetch when it is called as a method of another object.
// Every adapter that talks to the outside must survive that with its default fetch.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { DuprHttpProvider } from "../src/adapters/dupr";
import { ResendEmailSender } from "../src/adapters/email";
import { AppleIdentityVerifier, GoogleIdentityVerifier } from "../src/adapters/identity";
import { StripeConnectProvider } from "../src/adapters/payments";
import { PickleballComSource } from "../src/adapters/tournamentSources";

const real = globalThis.fetch;
let calls = 0;
beforeEach(() => {
  calls = 0;
  globalThis.fetch = function (this: unknown) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
    calls++;
    return Promise.resolve(new Response("{}", { status: 500 }));
  } as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = real;
});

const jwt = [{ alg: "RS256", kid: "k" }, { iss: "https://accounts.google.com", aud: "a", exp: 9e9 }].map((x) => btoa(JSON.stringify(x))).join(".") + ".c2ln";
const adapters: [string, () => Promise<unknown>][] = [
  ["DUPR", () => new DuprHttpProvider({ env: "uat", clientKey: "k", clientSecret: "s" }).verifyUser("t")],
  ["DUPR partner token", () => new DuprHttpProvider({ env: "uat", clientKey: "k", clientSecret: "s" }).checkKeys()],
  ["Stripe", () => new StripeConnectProvider("sk", "wh").accountStatus("acct")],
  ["Resend", () => new ResendEmailSender("k", "a@b.c").send({ to: "a@b.c", subject: "s", text: "t", html: "h" } as never)],
  ["Apple", () => new AppleIdentityVerifier(["a"]).verify(jwt)],
  ["Google", () => new GoogleIdentityVerifier(["a"]).verify(jwt)],
];
for (const [name, call] of adapters) {
  test(`${name} reaches the network on Workers`, async () => {
    const message = await call().then(() => "", (e) => String((e as Error).message));
    expect(message).not.toContain("Illegal invocation");
    expect(calls).toBeGreaterThan(0);
  });
}

test("no adapter keeps the bare built-in", async () => {
  const { Glob } = await import("bun");
  for await (const f of new Glob("*.ts").scan(`${import.meta.dir}/../src/adapters`)) {
    expect(await Bun.file(`${import.meta.dir}/../src/adapters/${f}`).text()).not.toMatch(/typeof fetch = fetch\b/);
  }
  expect(typeof PickleballComSource).toBe("function");
});

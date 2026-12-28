import * as assert from "node:assert/strict";
import { test } from "node:test";
import { announcedAddress, browserUrl, parseAddresses } from "../../../src/browser/window/addresses.js";
import { createBrowserPlan } from "../../../src/browser/window/browserPlan.js";
import { findTakenAddress, waitForAddress } from "../../../src/browser/window/readiness.js";

const urls = (text: string | undefined): string[] => parseAddresses(text).map((address) => address.url);

test("several addresses keep the order of the launch profile", () => {
  assert.deepEqual(urls("https://localhost:7001; http://localhost:5001;https://localhost:7001"), [
    "https://localhost:7001",
    "http://localhost:5001",
  ]);
});

test("an address for every network is opened as localhost", () => {
  for (const host of ["0.0.0.0", "*", "+", "[::]"]) {
    assert.deepEqual(parseAddresses(`http://${host}:8080`), [{ url: "http://localhost:8080", host: "localhost", port: 8080 }]);
  }
  assert.deepEqual(parseAddresses("http://[::1]:80"), [{ url: "http://[::1]:80", host: "::1", port: 80 }]);
});

test("ports come from the scheme when missing, and what cannot be opened is left out", () => {
  assert.deepEqual(parseAddresses("https://app.test")[0], { url: "https://app.test", host: "app.test", port: 443 });
  assert.deepEqual(urls("http://localhost:0;net.pipe://x;;unix:/tmp/a.sock"), []);
  assert.deepEqual(urls(undefined), []);
});

test("the program's own announcement is read from its output", () => {
  assert.equal(announcedAddress("info: Hosting\n      Now listening on: http://[::]:5145\n")?.url, "http://localhost:5145");
  assert.equal(announcedAddress("nothing here"), undefined);
});

test("launchUrl is a path of the app or a whole address", () => {
  assert.equal(browserUrl("http://localhost:1", undefined), "http://localhost:1");
  assert.equal(browserUrl("http://localhost:1", "/swagger?a=1"), "http://localhost:1/swagger?a=1");
  assert.equal(browserUrl("http://localhost:1", "https://other.test/x"), "https://other.test/x");
});

const plan = (env: Record<string, string>, profile = { launchBrowser: true, launchUrl: undefined as string | undefined }, inheritedEnv = {}) =>
  createBrowserPlan({ project: "/p.csproj", profile, env, inheritedEnv });

test("the plan finds the address where ASP.NET Core does", () => {
  assert.deepEqual(plan({ ASPNETCORE_URLS: "http://*:1" })?.addresses.map((a) => a.port), [1]);
  assert.deepEqual(plan({ ASPNETCORE_HTTP_PORTS: "8080;8081", ASPNETCORE_HTTPS_PORTS: "8443" })?.addresses.map((a) => a.url), [
    "https://localhost:8443",
    "http://localhost:8080",
    "http://localhost:8081",
  ]);
  assert.deepEqual(plan({}, undefined, { ASPNETCORE_HTTP_PORTS: "80" })?.addresses.map((a) => a.port), [80]);
  assert.deepEqual(plan({})?.addresses.map((a) => a.url), ["http://localhost:5000"]);
});

test("launchBrowser decides, except for a project that lives in the browser", () => {
  const off = { launchBrowser: false, launchUrl: undefined };
  assert.equal(plan({}, off), undefined);
  assert.equal(createBrowserPlan({ project: "p", profile: undefined, env: {}, inheritedEnv: {}, webAssembly: "hosted" }), undefined);
  assert.ok(createBrowserPlan({ project: "p", profile: off, env: {}, inheritedEnv: {}, webAssembly: "standalone" }));
});

test("a program without an address can still open a page", () => {
  assert.deepEqual(plan({}, { launchBrowser: true, launchUrl: "https://docs.test" })?.addresses, []);
});

const [https, http] = parseAddresses("https://localhost:7001;http://localhost:5001");
const never = new AbortController().signal;

test("the first address of the profile is preferred while the others wait a moment", async () => {
  let calls = 0;
  const probe = (address: { port: number }): Promise<boolean> => Promise.resolve(address.port === http.port || ++calls > 2);
  const found = await waitForAddress({ expected: [https, http], announced: () => undefined, signal: never, probe });
  assert.equal(found, https);
});

test("another address is taken when the first one stays silent", async () => {
  const probe = (address: { port: number }): Promise<boolean> => Promise.resolve(address.port === http.port);
  assert.equal(await waitForAddress({ expected: [https, http], announced: () => undefined, signal: never, probe }), http);
});

test("the announced address counts when none of the expected answers", async () => {
  const [other] = parseAddresses("http://localhost:6000");
  assert.equal(await waitForAddress({ expected: [http], announced: () => other, signal: never, probe: () => Promise.resolve(false) }), other);
});

test("where another program answered before, ours gets time to say where it is", async () => {
  const [other] = parseAddresses("http://localhost:6000");
  const occupied = { expected: [http], occupied: true, signal: never, probe: () => Promise.resolve(true) };
  let said = false;
  setTimeout(() => (said = true), 100);
  assert.equal(await waitForAddress({ ...occupied, announced: () => (said ? other : undefined) }), other);
  // A program that never says it gets its page all the same.
  assert.equal(await waitForAddress({ ...occupied, announced: () => undefined, occupiedGraceMs: 300 }), http);
});

test("a slow program is waited for, but not when its output goes to a terminal", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const [other] = parseAddresses("http://localhost:6000");
  const run = async (options: { unreadable?: boolean; saidAfter?: number; pausedUntil?: number }): Promise<{ url?: string; after: number }> => {
    const begin = Date.now();
    const time = (): number => Date.now() - begin;
    let result: { url?: string; after: number } | undefined;
    void waitForAddress({
      expected: [http],
      occupied: true,
      unreadable: options.unreadable,
      announced: () => (time() >= (options.saidAfter ?? Infinity) ? other : undefined),
      paused: () => time() < (options.pausedUntil ?? 0),
      signal: never,
      probe: () => Promise.resolve(true),
    }).then((found) => (result = { url: found?.url, after: time() }));
    while (!result && time() < 200_000) {
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(250);
    }
    assert.ok(result);
    return result;
  };
  assert.equal((await run({ saidAfter: 20_000 })).url, other.url);
  assert.equal((await run({ saidAfter: 100_000, pausedUntil: 90_000 })).url, other.url);
  const silent = await run({});
  assert.equal(silent.url, http.url);
  assert.ok(silent.after >= 30_000);
  const terminal = await run({ unreadable: true });
  assert.equal(terminal.url, http.url);
  assert.ok(terminal.after < 10_000);
});

test("Kestrel's default address is marked as a guess", () => {
  assert.equal(plan({})?.guessed, true);
  assert.equal(plan({ ASPNETCORE_URLS: "http://localhost:5000" })?.guessed, undefined);
});

test("waiting ends with the program", async () => {
  const ended = new AbortController();
  setTimeout(() => ended.abort(), 20);
  const found = await waitForAddress({ expected: [http], announced: () => undefined, signal: ended.signal, probe: () => Promise.resolve(false) });
  assert.equal(found, undefined);
});

test("a taken address is reported, but an ending program gets time to let go", async () => {
  assert.equal(await findTakenAddress([https, http], 0, (address) => Promise.resolve(address === http)), http);
  let calls = 0;
  assert.equal(await findTakenAddress([http], 2_000, () => Promise.resolve(++calls < 3)), undefined);
  assert.equal(await findTakenAddress([], 0), undefined);
});

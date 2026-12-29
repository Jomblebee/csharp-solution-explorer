import * as assert from "node:assert/strict";
import { test } from "node:test";
import { ForwardedPorts } from "../../src/shared/forwardedPorts.js";

test("ports are kept by purpose, also for the next window, and can be forgotten", async () => {
  const stored = new Map<string, unknown>();
  const state = {
    get: (key: string, otherwise?: unknown): never => (stored.get(key) ?? otherwise) as never,
    update: (key: string, value: unknown): Promise<void> => Promise.resolve(void stored.set(key, value)),
  };
  const ports = new ForwardedPorts(state);
  assert.equal(ports.get("browser"), undefined);
  await ports.set("browser", 4001);
  await ports.set("/p.csproj", 4002);
  const next = new ForwardedPorts(state);
  assert.deepEqual([next.get("browser"), next.get("/p.csproj")], [4001, 4002]);
  await next.set("/p.csproj", undefined);
  assert.deepEqual([next.get("browser"), next.get("/p.csproj")], [4001, undefined]);
});

import assert from "node:assert/strict";
import * as net from "node:net";
import { test } from "node:test";
import { freePort } from "../../src/shared/freePort.js";

test("freePort takes the preferred port when it is free, and another one when it is not", async () => {
  const port = await freePort();
  assert.equal(await freePort(port), port);

  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  try {
    const other = await freePort(port);
    assert.notEqual(other, port);
    assert.ok(other > 0);
  } finally {
    server.close();
  }
});

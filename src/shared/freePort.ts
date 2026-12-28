import * as net from "node:net";

/** A port nobody uses right now: `preferred` when it is free. */
export async function freePort(preferred = 0): Promise<number> {
  const server = net.createServer();
  const listen = (port: number): Promise<void> =>
    new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", resolve);
    });
  await listen(preferred).catch(() => listen(0));
  const { port } = server.address() as net.AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

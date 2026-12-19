// The test host is told to exit from two places: at the end of a normal session (awaited, before
// the socket is torn down) and from cleanup (cancel, failure, host gone). Sending it twice wrote
// into a socket the host had already closed, and the second send's rejected promise surfaced as an
// unhandled ERR_STREAM_DESTROYED after every session. This sends it at most once and never rejects.

/** Returns a function that runs `send` on its first call only; every call resolves, never rejects. */
export function createExitNotifier(send: () => Promise<void>): () => Promise<void> {
  let sent: Promise<void> | undefined;
  return () => {
    sent ??= Promise.resolve()
      .then(send)
      .catch(() => {
        /* the host is already gone: nothing left to tell it */
      });
    return sent;
  };
}

export const CLOSE_APP_MS = 3_000;

export interface Closable {
  server?: { closeAllConnections(): void };
  close(): PromiseLike<unknown>;
}

export async function closeWithin(app: Closable, withinMs = CLOSE_APP_MS): Promise<void> {
  app.server?.closeAllConnections();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`close() didn't finish within ${withinMs} ms`)),
      withinMs,
    );
  });
  try {
    await Promise.race([app.close(), late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function afterClosing(
  app: Closable | undefined,
  cleanup: () => unknown,
  withinMs = CLOSE_APP_MS,
): Promise<void> {
  try {
    if (app) await closeWithin(app, withinMs);
  } finally {
    await cleanup();
  }
}

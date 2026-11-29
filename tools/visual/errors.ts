export function messageOf(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.split("\n")[0];
}

const HANDLED = /^(?:[\w.]+: )?Route is already handled!$/;

const CLOSED =
  /^(?:[\w.]+: )?(?:Target page, context or browser has been closed|Page has been closed\.|Target closed|(?:Fetch r|R)esponse has been disposed)$/;

export interface MaybeClosed {
  isClosed(): boolean;
}

export function routeGone(error: unknown, page?: MaybeClosed): boolean {
  if (!(error instanceof Error)) return false;
  const message = error.message.split("\n")[0] ?? "";
  if (HANDLED.test(message)) return true;
  return CLOSED.test(message) && (page === undefined || page.isClosed());
}

export const settleRoute = (settling: Promise<unknown>, page?: MaybeClosed): Promise<void> =>
  settling.then(
    () => undefined,
    (error: unknown) => {
      if (!routeGone(error, page)) throw error;
    },
  );

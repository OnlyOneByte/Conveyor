export function messageOf(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.split("\n")[0];
}

const GONE = /Route is already handled|has been disposed|has been closed|Target closed/i;

export const routeGone = (error: unknown) => error instanceof Error && GONE.test(error.message);

export const settleRoute = (settling: Promise<unknown>): Promise<void> =>
  settling.then(
    () => undefined,
    (error: unknown) => {
      if (!routeGone(error)) throw error;
    },
  );

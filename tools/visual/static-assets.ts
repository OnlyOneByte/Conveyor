import { isHashedAsset, needsServiceWorker } from "./css-net.ts";
import { messageOf, routeGone, settleRoute } from "./errors.ts";
import type { Scene } from "./scene.ts";

export interface AssetRoute<R> {
  request(): { url(): string };
  fetch(): Promise<R>;
  fulfill(options: { response: R }): Promise<void>;
  abort(errorCode?: string): Promise<void>;
}

export interface RoutesAssets<R> {
  route(match: (url: URL) => boolean, handler: (route: AssetRoute<R>) => unknown): Promise<unknown>;
}

export type AssetFailed = (url: string, error: string) => void;

type Fetched<R> = { response: R } | { error: string } | { gone: true };

async function fetchTwice<R>(route: AssetRoute<R>): Promise<Fetched<R>> {
  for (let attempt = 1; ; attempt++) {
    try {
      return { response: await route.fetch() };
    } catch (err) {
      if (routeGone(err)) return { gone: true };
      if (attempt === 2) return { error: messageOf(err) };
    }
  }
}

export async function serveAsset<R>(route: AssetRoute<R>, failed: AssetFailed): Promise<void> {
  const fetched = await fetchTwice(route);
  if ("gone" in fetched) return;
  if ("response" in fetched) return settleRoute(route.fulfill({ response: fetched.response }));
  failed(route.request().url(), fetched.error);
  return settleRoute(route.abort("failed"));
}

export async function routeHashedAssets<R>(
  context: RoutesAssets<R>,
  scene: Scene,
  failed: AssetFailed,
): Promise<boolean> {
  if (needsServiceWorker(scene)) return false;
  await context.route(isHashedAsset, (route) => serveAsset(route, failed));
  return true;
}

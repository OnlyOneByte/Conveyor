import { expect, test } from "bun:test";
import { routeGone, settleRoute } from "./errors.ts";
import { rejection } from "./fixtures.ts";

const gone = [
  "route.fulfill: Route is already handled!",
  "route.abort: Route is already handled!",
  "route.fetch: Target page, context or browser has been closed",
  "route.continue: Target closed",
  "Page has been closed.",
  "response.json: Fetch response has been disposed",
  "route.fulfill: Target page, context or browser has been closed\nCall log:\n  - waiting for the route",
];

const real = [
  "The socket connection was closed unexpectedly",
  "route.fetch: The socket connection was closed unexpectedly",
  "route.fetch: socket has been disposed by the remote host",
  "route.fetch: request was not handled: connection reset by peer",
  "route.fulfill: Route is already handled! by a proxy that closed",
  "net::ERR_CONNECTION_CLOSED",
  "upstream proxy reported: Target closed",
];

const open = { isClosed: () => false };
const closed = { isClosed: () => true };

test("Playwright's own already-handled and closed-page errors count as a route that's gone", () => {
  for (const message of gone)
    expect([message, routeGone(new Error(message))]).toEqual([message, true]);
});

test("real network errors that only mention closed, disposed or handled still count as failures", () => {
  for (const message of real)
    expect([message, routeGone(new Error(message))]).toEqual([message, false]);
  expect(routeGone("route.fetch: Target closed")).toBe(false);
});

test("a closed-page error only counts when the page really is closed", () => {
  const error = new Error("route.fulfill: Target page, context or browser has been closed");
  expect([routeGone(error, open), routeGone(error, closed)]).toEqual([false, true]);
  const handled = new Error("route.fulfill: Route is already handled!");
  expect(routeGone(handled, open)).toBe(true);
});

test("settleRoute ignores a route that's gone and rethrows anything else", async () => {
  await settleRoute(Promise.reject(new Error("route.fulfill: Route is already handled!")));
  await settleRoute(Promise.reject(new Error("route.continue: Target closed")), closed);
  expect(
    await rejection(
      settleRoute(Promise.reject(new Error("The socket connection was closed unexpectedly"))),
    ),
  ).toBe("The socket connection was closed unexpectedly");
  expect(
    await rejection(settleRoute(Promise.reject(new Error("route.continue: Target closed")), open)),
  ).toBe("route.continue: Target closed");
});

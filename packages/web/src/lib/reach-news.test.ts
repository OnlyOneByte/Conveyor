import { describe, expect, test } from "bun:test";
import { type Reach, reachNews, toneNews } from "./reach-news.js";

const seen = (entries: [string, Reach][]) => new Map(entries);

describe("news of a printer coming and going", () => {
  test("says nothing about the first reading of each printer", () => {
    const first = reachNews(seen([]), [
      { id: "a", name: "Voron", reach: "up" },
      { id: "b", name: "Elegoo", reach: "down" },
    ]);
    expect(first.said).toBe("");
    expect(first.back).toEqual([]);
    expect([...first.next]).toEqual([
      ["a", "up"],
      ["b", "down"],
    ]);
  });

  test("names each printer that came back or dropped off, in reading order", () => {
    const news = reachNews(
      seen([
        ["a", "down"],
        ["b", "up"],
        ["c", "up"],
      ]),
      [
        { id: "a", name: "Voron", reach: "up" },
        { id: "b", name: "Elegoo", reach: "down" },
        { id: "c", name: "Prusa", reach: "up" },
      ],
    );
    expect(news.said).toBe("Voron is back online. Elegoo isn't answering.");
    expect(news.back).toEqual(["a"]);
  });

  test("a card's tone change speaks only when its printer comes back or drops off", async () => {
    const said: string[] = [];
    const say = (text: string) => said.push(text);
    expect(toneNews("Voron", "ready", "busy", say)).toBe(false);
    expect(toneNews("Prusa", "checking", "offline", say)).toBe(false);
    expect(toneNews("Prusa", "checking", "ready", say)).toBe(false);
    await Promise.resolve();
    expect(said).toEqual([]);
    expect(toneNews("Elegoo", "offline", "ready", say)).toBe(true);
    await Promise.resolve();
    expect(toneNews("Voron", "offline", "busy", say)).toBe(true);
    await Promise.resolve();
    expect(said).toEqual(["Elegoo is back online.", "Voron is back online."]);
  });

  test("cards that change in the same refresh share one announcement", async () => {
    const said: string[] = [];
    const say = (text: string) => said.push(text);
    expect(toneNews("Elegoo", "offline", "ready", say)).toBe(true);
    expect(toneNews("Garage", "ready", "offline", say)).toBe(false);
    expect(said).toEqual([]);
    await Promise.resolve();
    expect(said).toEqual(["Elegoo is back online. Garage isn't answering."]);
  });

  test("keeps the last known reach while a printer is still being checked", () => {
    const news = reachNews(seen([["a", "down"]]), [{ id: "a", name: "Voron", reach: null }]);
    expect(news.said).toBe("");
    expect(news.next.get("a")).toBe("down");
  });
});

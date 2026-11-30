export const toMs = (value: string) => {
  const n = Number.parseFloat(value);
  if (!Number.isFinite(n)) return 0;
  return value.trim().endsWith("ms") ? n : n * 1000;
};

export const firstShown = <T extends { getClientRects(): ArrayLike<unknown> }>(
  items: Iterable<T>,
) => [...items].find((item) => item.getClientRects().length > 0) ?? null;

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const centre = (rect: Rect) => [rect.left + rect.width / 2, rect.top + rect.height / 2];

export function handOff(from: { getBoundingClientRect(): Rect }, label: string) {
  const to = firstShown(document.querySelectorAll<HTMLElement>("[data-belt-in]"));
  if (!to) return;
  const style = getComputedStyle(document.documentElement);
  const time = toMs(style.getPropertyValue("--t-hop"));
  if (time <= 0) return;
  const [x0, y0] = centre(from.getBoundingClientRect());
  const [x1, y1] = centre(to.getBoundingClientRect());
  const token = document.createElement("span");
  token.className = "handoff";
  token.textContent = label;
  token.setAttribute("aria-hidden", "true");
  token.style.left = `${x0}px`;
  token.style.top = `${y0}px`;
  document.body.append(token);
  const move = token.animate(
    [
      { translate: "-50% -50%", scale: 1, opacity: 1 },
      { translate: `calc(${x1 - x0}px - 50%) calc(${y1 - y0}px - 50%)`, scale: 0.5, opacity: 0 },
    ],
    { duration: time, easing: style.getPropertyValue("--ease-move").trim() || "ease" },
  );
  const done = (event: Event) => {
    if (event.target !== to) return;
    to.classList.remove("arrived");
    to.removeEventListener("animationend", done);
  };
  return move.finished.then(
    () => {
      token.remove();
      to.addEventListener("animationend", done);
      to.classList.add("arrived");
    },
    () => token.remove(),
  );
}

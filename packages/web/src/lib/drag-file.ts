export type Drag = "stl" | "wrong" | null;

const STL_TYPES = new Set([
  "",
  "application/octet-stream",
  "application/sla",
  "application/vnd.ms-pki.stl",
  "model/stl",
  "model/x.stl-ascii",
  "model/x.stl-binary",
]);

interface Item {
  kind: string;
  type: string;
}

export function dragKind(transfer: { items?: ArrayLike<Item> } | null | undefined): Drag {
  const files = Array.from(transfer?.items ?? []).filter((item) => item.kind === "file");
  if (!files.length) return null;
  return files.some((item) => STL_TYPES.has(item.type)) ? "stl" : "wrong";
}

export const isStl = (name: string) => name.toLowerCase().endsWith(".stl");

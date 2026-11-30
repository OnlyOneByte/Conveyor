import { type StepRunner, wrongKind } from "../step.ts";

declare module "../step.ts" {
  interface StepKinds {
    drag: {
      drag: string;
      name: string;
      mime: string;
      text?: string;
      end?: "drop" | "leave";
    };
  }
}

export const step: StepRunner = {
  kind: "drag",
  run: async (page, step) => {
    if (!("drag" in step)) throw wrongKind("drag", step);
    const file = JSON.stringify([step.text ?? "", step.name, step.mime]);
    const dataTransfer = await page.evaluateHandle(
      `(() => { const [text, name, type] = ${file}; const moved = new DataTransfer();` +
        " moved.items.add(new File([text], name, { type })); return moved; })()",
    );
    const target = page.locator(step.drag).first();
    for (const kind of ["dragenter", "dragover"])
      await target.dispatchEvent(kind, { dataTransfer });
    if (step.end === "drop") await target.dispatchEvent("drop", { dataTransfer });
    if (step.end === "leave") await target.dispatchEvent("dragleave", { dataTransfer });
    await dataTransfer.dispose();
  },
};

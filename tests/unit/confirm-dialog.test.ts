import { describe, it, expect } from "vitest";
import { confirmFromText } from "@/components/ui/confirm-dialog";

describe("confirmFromText", () => {
  it("splits 'Title\\n\\nBody'", () => {
    expect(confirmFromText('Delete this stage note?\n\n"Dug trench"')).toEqual({ title: "Delete this stage note?", message: '"Dug trench"' });
  });
  it("first sentence becomes the title", () => {
    expect(confirmFromText('Delete the template "Lot"? Jobs made from it are not changed.', { destructive: true })).toEqual({
      title: 'Delete the template "Lot"?',
      message: "Jobs made from it are not changed.",
      destructive: true,
    });
  });
  it("a single sentence is just a title", () => {
    expect(confirmFromText("Close this mistake with no cost on it?")).toEqual({ title: "Close this mistake with no cost on it?" });
  });
});

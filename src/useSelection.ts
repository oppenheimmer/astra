import { useState } from "react";
import type { SkyObject, Star } from "./types";

/**
 * What the explorer shows: a sky object, with a Gaia star kept on the chart while it is selected
 * (it may lie beyond the loaded field), or a deep-space craft, which is not a sky object.
 */
type Selection = { kind: "object"; id: string; star?: Star } | { kind: "craft"; id: string } | null;

/** One selection at a time: choosing an object lets go of a craft, and the other way round. */
export function useSelection() {
  const [selection, setSelection] = useState<Selection>(null);
  return {
    objectId: selection?.kind === "object" ? selection.id : null,
    craftId: selection?.kind === "craft" ? selection.id : null,
    pinnedStar: selection?.kind === "object" ? (selection.star ?? null) : null,
    selectObject: (o: SkyObject) =>
      setSelection({ kind: "object", id: o.id, ...(o.star?.source === "Gaia DR3" ? { star: o.star } : {}) }),
    selectCraft: (id: string) => setSelection({ kind: "craft", id }),
    clear: () => setSelection(null),
  };
}

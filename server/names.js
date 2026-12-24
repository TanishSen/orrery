// Which names the server lets in, and what to offer when one is taken.

import { RegExpMatcher, englishDataset, englishRecommendedTransformers } from "obscenity";
import { LONGEST, nameId, nameProblem, tidyName } from "../src/names.js";

const rude = new RegExpMatcher({ ...englishDataset.build(), ...englishRecommendedTransformers });

export function nameTrouble(name) {
  if (typeof name !== "string") return "Add a name.";
  return nameProblem(name) || (rude.hasMatch(tidyName(name)) ? "Pick another name." : "");
}

// The first of "Asha 2", "Asha 3" and so on that nobody has.
export async function freeName(name, store) {
  const letters = [...tidyName(name)];
  const names = Array.from({ length: 8 }, (_, i) => {
    const end = ` ${i + 2}`;
    return letters.slice(0, LONGEST - end.length).join("").trim() + end;
  });
  const taken = await store.taken(names.map(nameId));
  return names[taken.indexOf(false)] ?? "";
}

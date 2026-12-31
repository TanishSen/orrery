// Which names the server lets in, and what to offer when one is taken.

import { DataSet, RegExpMatcher, englishDataset, englishRecommendedTransformers, parseRawPattern } from "obscenity";
import { LONGEST, nameId, nameProblem, tidyName } from "../src/names.js";

// Hindi as it is typed in English letters. A | is the edge of a word, for the ones that are
// also a part of harmless words.
const hindi = `chutiy chootiy chutia madarchod maderchod madarjaat behenchod behnchod bahenchod bhenchod bhanchod benchod
  bhosdi bhosdk bhosad |bsdk| |gandu| |gaandu| |gand| |gaand| |jhatu| |jhaatu| |lauda| |lawda| |laude| |lavde| |lawde| |harami| |haramkhor|`;
const words = new DataSet().addAll(englishDataset);
for (const word of hindi.split(/\s+/)) words.addPhrase((phrase) => phrase.setMetadata({ originalWord: word }).addPattern(parseRawPattern(word)));
const rude = new RegExpMatcher({ ...words.build(), ...englishRecommendedTransformers });

// And in its own letters, which the matcher above leaves out.
const letters = (text) => text.normalize("NFKC").replace(/[^\p{L}\p{M}]/gu, "");
const devanagari = ["चूतिय", "चुतिय", "मादरचोद", "बहनचोद", "भेनचोद", "भैनचोद", "बेहनचोद", "भोसड़ी", "भोसडी", "गांडू", "गाँडू", "लौड़ा", "लौडा", "हरामी", "हरामखोर"].map(letters);

const isRude = (name) => rude.hasMatch(name) || devanagari.some((word) => letters(name).includes(word));

export function nameTrouble(name) {
  if (typeof name !== "string") return "Add a name.";
  return nameProblem(name) || (isRude(tidyName(name)) ? "Pick another name." : "");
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

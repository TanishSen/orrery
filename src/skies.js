// The skies a trip passes through. Each one begins at a score, and brings two new
// stones with it. Nothing in here changes how the comet flies.

import { STONES } from "./stones.js";

const stones = (...names) => names.map((name) => STONES.findIndex((stone) => stone.name === name));

// `light` runs from the brightest part of the sky to its edge, `line` is the ink of
// the chart, and `rim` is what the sky puts on the edge of a planet. A stone that
// would be hard to see against a sky isn't in its list.
export const SKIES = [
  {
    from: 0, // Prussian blue
    light: ["#0d4163", "#083049", "#031624"],
    line: [176, 208, 224],
    rim: [0.45, 0.8, 1],
    fresh: [],
    stones: stones("Malachite", "Carnelian", "Alabaster", "Amethyst", "Tiger’s eye", "Rhodonite", "Turquoise", "Onyx", "Lapis lazuli"),
  },
  {
    from: 10, // violet
    light: ["#3a2f86", "#251c5e", "#0f0a2c"],
    line: [198, 194, 236],
    rim: [0.68, 0.66, 1],
    fresh: stones("Agate", "Larimar"),
    stones: stones("Malachite", "Carnelian", "Alabaster", "Tiger’s eye", "Rhodonite", "Turquoise"),
  },
  {
    from: 15, // purple
    light: ["#642a7c", "#421a55", "#1b0826"],
    line: [220, 194, 232],
    rim: [0.86, 0.6, 1],
    fresh: stones("Ocean jasper", "Amber"),
    stones: stones("Alabaster", "Turquoise", "Agate", "Larimar", "Malachite", "Tiger’s eye"),
  },
  {
    from: 20, // a little red
    light: ["#7f2b35", "#54191f", "#23070c"],
    line: [236, 198, 192],
    rim: [1, 0.66, 0.6],
    fresh: stones("Fluorite", "Labradorite"),
    stones: stones("Alabaster", "Turquoise", "Larimar", "Lapis lazuli", "Ocean jasper", "Malachite", "Amber"),
  },
  {
    from: 25, // a little pink
    light: ["#84305f", "#5d2041", "#2a0b1d"],
    line: [242, 200, 220],
    rim: [1, 0.62, 0.84],
    fresh: stones("Moonstone", "Meteorite"),
    stones: stones("Onyx", "Turquoise", "Fluorite", "Agate", "Labradorite", "Lapis lazuli", "Amber"),
  },
  {
    from: 40, // darker
    light: ["#2b1d33", "#170f1e", "#060409"],
    line: [206, 198, 218],
    rim: [0.72, 0.62, 0.9],
    fresh: stones("Opal", "Sunstone"),
    stones: stones("Moonstone", "Fluorite", "Larimar", "Amber", "Agate", "Meteorite", "Amethyst", "Rhodonite", "Ocean jasper"),
  },
];

export const skyAt = (score) => SKIES.findLastIndex((sky) => sky.from <= score);

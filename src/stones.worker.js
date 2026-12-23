import { makeStone } from "./stones.js";

onmessage = ({ data: index }) => {
  const map = makeStone(index);
  postMessage({ index, map }, [map.buffer]);
};

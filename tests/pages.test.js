// The pages for reading: both stores send people there, so they have to open and work
// without the game.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { startServer } from "../server/index.js";

const server = await startServer({ port: 0, scoresOnly: true });
after(() => server.close());
const get = (path) => fetch(`http://127.0.0.1:${server.port}/${path}`);

for (const name of ["privacy", "support", "delete"]) {
  test(`the ${name} page opens, and every link on it goes somewhere`, async () => {
    const response = await get(name);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/html/);
    const html = await response.text();
    assert.match(html, /<title>.+ - Orrery<\/title>/);
    assert.ok(!html.includes("<script"), "it needs no script");
    assert.ok(!html.includes("{{"), "nothing is left to fill in");
    for (const [, to] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^(https:|mailto:)/.test(to)) continue;
      assert.equal((await get(to.replace("./", ""))).status, 200, to);
    }
  });
}

test("the stores' wishes are met", async () => {
  const gone = await (await get("delete")).text();
  for (const word of ["Orrery", "Tanish Sen", "What is deleted", "What is left", "mailto:"]) assert.ok(gone.includes(word), word);
  const privacy = await (await get("privacy")).text();
  for (const word of ["How long it is kept", "13 and older", 'href="delete"', "mailto:"]) assert.ok(privacy.includes(word), word);
  assert.match(await (await get("")).text(), /href="privacy"/);
});

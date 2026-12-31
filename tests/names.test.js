// Which names the server lets in.
import assert from "node:assert/strict";
import { test } from "node:test";
import { nameTrouble } from "../server/names.js";

test("rude names are turned away, in English and in Hindi", () => {
  for (const name of ["Fuck", "Chutiya", "ch00tiya", "BhenChod 2", "bhosdike", "BSDK", "Gaandu", "चूतिया", "मादर चोद"]) {
    assert.equal(nameTrouble(name), "Pick another name.", name);
  }
});

test("harmless names that look a little like them are let in", () => {
  for (const name of ["Asha", "Randi", "Gandhi", "Gandalf", "Chutney", "Lundberg", "Harish", "Brigand", "Bhosale", "Scunthorpe", "आशा", "गांधी", "হাসি"]) {
    assert.equal(nameTrouble(name), "", name);
  }
});

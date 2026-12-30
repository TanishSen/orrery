// Keeps PINs so that nobody can read them back: a slow hash, with a salt of its own.

import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const slow = promisify(scrypt);
const LENGTH = 32;
const COST = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function scramble(pin) {
  const salt = randomBytes(16);
  return `${salt.toString("base64url")}.${(await slow(pin, salt, LENGTH, COST)).toString("base64url")}`;
}

// Takes as long when there is no PIN to compare with.
export async function matches(pin, kept) {
  const [salt, hash] = (kept || ".").split(".");
  const made = await slow(pin, Buffer.from(salt, "base64url"), LENGTH, COST);
  const right = Buffer.from(hash, "base64url");
  return right.length === LENGTH && timingSafeEqual(made, right);
}

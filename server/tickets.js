// Tickets for a game. Each one says when it was handed out, decides the seed, and carries a
// signature, so that nobody can make their own or pick a seed. Servers that share the key
// needn't write down what they handed out, and any of them can check a trip when it is over.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const BODY = 12; // bytes: six for the time, and six that nobody can guess
const MARK = 12; // of the signature

export function createTickets(key) {
  const mac = (what, body) => createHmac("sha256", key).update(what).update(body).digest();
  const ticket = (body) => ({
    id: Buffer.concat([body, mac("ticket", body).subarray(0, MARK)]).toString("base64url"),
    seed: mac("seed", body).readUInt32BE() >>> 1,
    at: body.readUIntBE(0, 6),
  });

  return {
    make(at) {
      const body = randomBytes(BODY);
      body.writeUIntBE(Math.floor(at), 0, 6);
      return ticket(body);
    },

    // Null if it isn't one of ours.
    read(id) {
      if (typeof id !== "string" || !/^[\w-]{32}$/.test(id)) return null;
      const all = Buffer.from(id, "base64url");
      const body = all.subarray(0, BODY);
      return timingSafeEqual(all.subarray(BODY), mac("ticket", body).subarray(0, MARK)) ? ticket(body) : null;
    },
  };
}

// Makes the key pair that lets Tavelle send phone notifications.
//
//   node scripts/make-vapid-keys.mjs
//
// Run it once per environment. The public key can be seen by anyone; the
// private key is a secret:
//   local:    paste both lines into apps/api/.dev.vars
//   deployed: wrangler secret put VAPID_PRIVATE_KEY   (and VAPID_PUBLIC_KEY as a var or secret)
// Changing the keys later means everyone has to turn notifications on again.

import { webcrypto as crypto } from "node:crypto";

const b64url = (bytes) => Buffer.from(bytes).toString("base64url");

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
  "sign",
  "verify",
]);
const publicRaw = await crypto.subtle.exportKey("raw", pair.publicKey);
const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);

console.log(`VAPID_PUBLIC_KEY=${b64url(publicRaw)}`);
console.log(`VAPID_PRIVATE_KEY=${privateJwk.d}`);

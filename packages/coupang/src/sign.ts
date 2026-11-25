import { createHmac } from "node:crypto";

const pad = (n: number) => String(n).padStart(2, "0");

/** UTC time as yyMMddTHHmmssZ, the format Coupang's CEA signature expects. */
export function signedDate(now: Date): string {
  return (
    pad(now.getUTCFullYear() % 100) +
    pad(now.getUTCMonth() + 1) +
    pad(now.getUTCDate()) +
    "T" +
    pad(now.getUTCHours()) +
    pad(now.getUTCMinutes()) +
    pad(now.getUTCSeconds()) +
    "Z"
  );
}

/**
 * Authorization header value:
 * signature = hex(HMAC-SHA256(secretKey, signedDate + method + path + query)), query without "?".
 */
export function authorizationHeader(opts: {
  method: string;
  path: string;
  query: string;
  accessKey: string;
  secretKey: string;
  now: Date;
}): string {
  const datetime = signedDate(opts.now);
  const query = opts.query.startsWith("?") ? opts.query.slice(1) : opts.query;
  const signature = createHmac("sha256", opts.secretKey)
    .update(datetime + opts.method + opts.path + query)
    .digest("hex");
  return `CEA algorithm=HmacSHA256, access-key=${opts.accessKey}, signed-date=${datetime}, signature=${signature}`;
}

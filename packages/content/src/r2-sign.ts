// Cloudflare R2 (S3-compatible) request signing, AWS Signature V4. Pure functions with no network
// code: the worker's R2 client (@repo/video) signs uploads with it, and the admin presigns
// short-lived GET URLs to play narration from the private bucket. Secrets never leave this module.
import { createHash, createHmac } from "node:crypto";

export interface R2Credentials {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

const REGION = "auto";
const SERVICE = "s3";

export const r2Endpoint = (accountId: string) => `https://${accountId}.r2.cloudflarestorage.com`;

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();
/** RFC 3986 encoding as S3 expects. */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const objectPath = (bucket: string, key: string) => `/${enc(bucket)}/${key.split("/").map(enc).join("/")}`;
const amzDate = (now: Date) => now.toISOString().replace(/[-:]|\.\d{3}/g, "");

function signature(secret: string, day: string, stringToSign: string): string {
  const key = hmac(hmac(hmac(hmac(`AWS4${secret}`, day), REGION), SERVICE), "aws4_request");
  return createHmac("sha256", key).update(stringToSign).digest("hex");
}

/** A URL (GET unless `method` says otherwise) valid for `expiresSec` seconds (the bucket itself stays private). */
export function presignR2Url(
  creds: R2Credentials,
  {
    key,
    expiresSec,
    now = new Date(),
    responseContentDisposition,
    method = "GET",
  }: {
    /** PUT: lets a file stream into the bucket without hashing it first. */
    method?: "GET" | "PUT";
    key: string;
    expiresSec: number;
    now?: Date;
    /** e.g. `attachment; filename="cashpick-K7P.mp4"`: the browser saves the file under this name. */
    responseContentDisposition?: string;
  },
): string {
  const host = new URL(r2Endpoint(creds.accountId)).host;
  const date = amzDate(now);
  const day = date.slice(0, 8);
  const scope = `${day}/${REGION}/${SERVICE}/aws4_request`;
  const path = objectPath(creds.bucket, key);
  const params: [string, string][] = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${creds.accessKeyId}/${scope}`],
    ["X-Amz-Date", date],
    ["X-Amz-Expires", String(expiresSec)],
    ["X-Amz-SignedHeaders", "host"],
    ...(responseContentDisposition ? ([["response-content-disposition", responseContentDisposition]] as [string, string][]) : []),
  ];
  const query = params
    .map(([k, v]) => `${enc(k)}=${enc(v)}`)
    .sort()
    .join("&");
  const canonical = [method, path, query, `host:${host}`, "", "host", "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", date, scope, sha256(canonical)].join("\n");
  return `https://${host}${path}?${query}&X-Amz-Signature=${signature(creds.secretAccessKey, day, toSign)}`;
}

/** URL and headers for a signed PUT/GET/DELETE with the payload hash (fetch adds Host itself). */
export function signR2Request(
  creds: R2Credentials,
  {
    method,
    key,
    body = new Uint8Array(),
    contentType,
    now = new Date(),
  }: { method: "PUT" | "GET" | "DELETE"; key: string; body?: Uint8Array; contentType?: string; now?: Date },
): { url: string; headers: Record<string, string> } {
  const host = new URL(r2Endpoint(creds.accountId)).host;
  const date = amzDate(now);
  const day = date.slice(0, 8);
  const scope = `${day}/${REGION}/${SERVICE}/aws4_request`;
  const path = objectPath(creds.bucket, key);
  const payloadHash = sha256(body);
  const signed: Record<string, string> = {
    ...(contentType ? { "content-type": contentType } : {}),
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": date,
  };
  const names = Object.keys(signed).sort();
  const canonical = [method, path, "", ...names.map((n) => `${n}:${signed[n]}`), "", names.join(";"), payloadHash].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", date, scope, sha256(canonical)].join("\n");
  const { host: _host, ...headers } = signed;
  void _host;
  return {
    url: `https://${host}${path}`,
    headers: {
      ...headers,
      authorization: `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature(creds.secretAccessKey, day, toSign)}`,
    },
  };
}

/** R2 settings from the environment, or null when any is missing. */
export function r2CredentialsFromEnv(env: Record<string, string | undefined>): R2Credentials | null {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = env;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET) return null;
  return { accountId: R2_ACCOUNT_ID, accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, bucket: R2_BUCKET };
}

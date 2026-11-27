// Step 9: connection options for Supabase Postgres. The transaction pooler (port 6543, or
// ?pgbouncer=true) does not support prepared statements, so they must be turned off there.
// No real connections are opened in these tests.
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectionOptions } from "./client";
import * as dbIndex from "./index";

const LOCAL = "postgres://postgres:postgres@localhost:5434/coupang";
const SUPABASE_TX_POOLER = "postgresql://postgres.abcd:pw@aws-0-ap-northeast-2.pooler.supabase.com:6543/postgres";
const SUPABASE_SESSION_POOLER = "postgresql://postgres.abcd:pw@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("connectionOptions", () => {
  it("keeps prepared statements and a pool of 5 for a local database", () => {
    expect(connectionOptions(LOCAL, {})).toEqual({ max: 5, prepare: true });
  });

  it("turns prepared statements off for the Supabase transaction pooler (port 6543)", () => {
    expect(connectionOptions(SUPABASE_TX_POOLER, {}).prepare).toBe(false);
  });

  it("turns prepared statements off when the URL has pgbouncer=true", () => {
    expect(connectionOptions(`${SUPABASE_SESSION_POOLER}?pgbouncer=true`, {}).prepare).toBe(false);
    expect(connectionOptions(`${LOCAL}?sslmode=require&pgbouncer=true`, {}).prepare).toBe(false);
  });

  it("turns prepared statements off for port 6543 even with other query options", () => {
    expect(connectionOptions(`${SUPABASE_TX_POOLER}?sslmode=require`, {}).prepare).toBe(false);
  });

  it("keeps prepared statements for the session pooler (port 5432) and pgbouncer=false", () => {
    expect(connectionOptions(SUPABASE_SESSION_POOLER, {}).prepare).toBe(true);
    expect(connectionOptions(`${SUPABASE_SESSION_POOLER}?pgbouncer=false`, {}).prepare).toBe(true);
  });

  it("does not mistake 6543 elsewhere in the URL (password, database name) for the port", () => {
    expect(connectionOptions("postgres://u:6543@localhost:5434/db6543", {}).prepare).toBe(true);
  });

  it("uses DB_POOL_MAX when it is a positive integer", () => {
    expect(connectionOptions(LOCAL, { DB_POOL_MAX: "10" }).max).toBe(10);
    expect(connectionOptions(LOCAL, { DB_POOL_MAX: "1" }).max).toBe(1);
  });

  it.each(["", "0", "-3", "abc", "2.5", "  "])("falls back to 5 when DB_POOL_MAX is %j", (value) => {
    expect(connectionOptions(LOCAL, { DB_POOL_MAX: value }).max).toBe(5);
  });

  it("falls back to 5 when the env argument is omitted and DB_POOL_MAX is not set", () => {
    vi.stubEnv("DB_POOL_MAX", "");
    expect(connectionOptions(LOCAL)).toEqual({ max: 5, prepare: true });
  });

  it("returns integers only", () => {
    expect(Number.isInteger(connectionOptions(LOCAL, { DB_POOL_MAX: "7" }).max)).toBe(true);
  });
});

describe("@repo/db exports", () => {
  it("exports connectionOptions and still exports createDb", () => {
    expect(typeof (dbIndex as Record<string, unknown>).connectionOptions).toBe("function");
    expect(typeof dbIndex.createDb).toBe("function");
  });
});

import { describe, expect, it } from "vitest";
import { assertLocalDatabase } from "./env";

describe("assertLocalDatabase", () => {
  it("allows local databases", () => {
    expect(() => assertLocalDatabase("postgres://postgres:postgres@localhost:5434/coupang")).not.toThrow();
    expect(() => assertLocalDatabase("postgres://u:p@127.0.0.1:5432/db")).not.toThrow();
  });

  it("refuses remote databases such as Supabase or Neon", () => {
    expect(() => assertLocalDatabase("postgres://u:p@db.abcd.supabase.co:5432/postgres")).toThrow(/non-local/);
    expect(() => assertLocalDatabase("postgres://u:p@ep-x.ap-southeast-1.aws.neon.tech/db")).toThrow(/non-local/);
  });
});

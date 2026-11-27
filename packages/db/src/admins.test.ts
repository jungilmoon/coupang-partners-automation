import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { findAdminByEmail, markAdminMfa, upsertAdmin } from "./admins";
import * as dbIndex from "./index";
import * as schema from "./schema";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

async function createTestDb() {
  const db = drizzle({ client: new PGlite(), schema });
  await migrate(db, { migrationsFolder });
  return db;
}

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe("admins", () => {
  let db: TestDb;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("is exported from the package index", () => {
    expect(dbIndex.findAdminByEmail).toBe(findAdminByEmail);
    expect(dbIndex.upsertAdmin).toBe(upsertAdmin);
    expect(dbIndex.markAdminMfa).toBe(markAdminMfa);
  });

  describe("upsertAdmin", () => {
    it("stores the email lowercased and trimmed and returns id, email and role", async () => {
      const admin = await upsertAdmin(db, { email: "  Operator@Example.COM ", role: "operator" });
      expect(admin).toEqual({ id: expect.stringMatching(UUID), email: "operator@example.com", role: "operator" });
      const rows = await db.select().from(schema.admins);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ id: admin.id, email: "operator@example.com", role: "operator", mfaEnabled: false });
    });

    it("updates the role when called again with the same email (any case), keeping one row and the id", async () => {
      const first = await upsertAdmin(db, { email: "editor@example.com", role: "editor" });
      const second = await upsertAdmin(db, { email: "EDITOR@example.com ", role: "operator" });
      expect(second).toEqual({ id: first.id, email: "editor@example.com", role: "operator" });
      const rows = await db.select().from(schema.admins);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.role).toBe("operator");
    });

    it("does not reset MFA when the role changes", async () => {
      await upsertAdmin(db, { email: "editor@example.com", role: "editor" });
      await markAdminMfa(db, "editor@example.com", true);
      await upsertAdmin(db, { email: "editor@example.com", role: "operator" });
      expect((await findAdminByEmail(db, "editor@example.com"))!.mfaEnabled).toBe(true);
    });
  });

  describe("findAdminByEmail", () => {
    it("returns null for an unknown email", async () => {
      expect(await findAdminByEmail(db, "nobody@example.com")).toBeNull();
    });

    it("matches case-insensitively and ignores surrounding spaces", async () => {
      const admin = await upsertAdmin(db, { email: "editor@example.com", role: "editor" });
      const found = await findAdminByEmail(db, "  Editor@EXAMPLE.com ");
      expect(found).toEqual({ id: admin.id, email: "editor@example.com", role: "editor", mfaEnabled: false });
    });

    it("finds a row that was inserted with a mixed-case email directly", async () => {
      await db.insert(schema.admins).values({ email: "Mixed@Example.com", role: "editor" });
      expect(await findAdminByEmail(db, "mixed@example.com")).toMatchObject({ role: "editor" });
    });

    it("does not match a different email that only shares a prefix", async () => {
      await upsertAdmin(db, { email: "editor@example.com", role: "editor" });
      expect(await findAdminByEmail(db, "editor@example.co")).toBeNull();
      expect(await findAdminByEmail(db, "%")).toBeNull();
    });
  });

  describe("markAdminMfa", () => {
    it("turns MFA on and off", async () => {
      await upsertAdmin(db, { email: "operator@example.com", role: "operator" });
      await markAdminMfa(db, "Operator@Example.com", true);
      expect((await findAdminByEmail(db, "operator@example.com"))!.mfaEnabled).toBe(true);
      await markAdminMfa(db, "operator@example.com", false);
      expect((await findAdminByEmail(db, "operator@example.com"))!.mfaEnabled).toBe(false);
    });

    it("does not create an admin for an unknown email", async () => {
      await markAdminMfa(db, "nobody@example.com", true);
      expect(await db.select().from(schema.admins)).toHaveLength(0);
    });
  });
});

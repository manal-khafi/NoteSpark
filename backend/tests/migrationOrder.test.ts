import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prismaClient";
import { migrationOrderProblems, nextMigrationName } from "../src/utils/migrationNames";

afterAll(() => prisma.$disconnect());

describe("migration order", () => {
  it("no migration sorts before one that was applied earlier", async () => {
    const folders = readdirSync(join(__dirname, "../prisma/migrations"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    const rows = await prisma.$queryRaw<{ migration_name: string }[]>`
      SELECT migration_name FROM _prisma_migrations WHERE rolled_back_at IS NULL ORDER BY started_at, migration_name`;
    expect(folders.length).toBeGreaterThan(8);
    expect(migrationOrderProblems(folders, rows.map((row) => row.migration_name))).toEqual([]);
  });

  it("finds one that sorts too early, applied or not", () => {
    const a = "20261231120000_add_two_factor";
    const b = "20261230220000_uses_two_factor";
    expect(migrationOrderProblems([a, b], [a])).toHaveLength(1);
    expect(migrationOrderProblems([a, b], [a, b])).toHaveLength(1);
    expect(migrationOrderProblems([a, "20261231120100_add_comments"], [a])).toEqual([]);
    expect(migrationOrderProblems(["add_things"], [])).toHaveLength(1);
  });

  it("names a new one after all the others, even if the last is dated in the future", () => {
    const existing = ["20261231120000_a", "20261231120100_b"];
    expect(nextMigrationName(existing, "add_c", new Date("2026-12-30T21:00:00Z"))).toBe("20261231120200_add_c");
    expect(nextMigrationName(existing, "add_c", new Date("2027-02-01T08:30:05Z"))).toBe("20270201083005_add_c");
    expect(nextMigrationName(["20261231235930_a"], "add_c", new Date("2026-12-30T21:00:00Z"))).toBe("20270101000030_add_c");
    expect(() => nextMigrationName(existing, "../x")).toThrow();
  });
});

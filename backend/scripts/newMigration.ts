import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import "dotenv/config";
import { nextMigrationName } from "../src/utils/migrationNames";

// npm run migration:new -- add_something
// Writes the SQL for the changes made in schema.prisma, compared with the local database, in a
// new folder that sorts after every existing migration. It applies nothing: read the SQL first.
const LOCAL = ["db", "localhost", "127.0.0.1"];
const dir = join(__dirname, "../prisma/migrations");

const host = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).hostname : "";
if (!LOCAL.includes(host)) {
  console.error("DATABASE_URL isn’t a local database. Nothing was done.");
  process.exit(1);
}
const existing = readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
const name = nextMigrationName(existing, process.argv[2] ?? "");
const schema = join(__dirname, "../prisma/schema.prisma");
const diff = spawnSync(
  "npx",
  ["prisma", "migrate", "diff", "--from-schema-datasource", schema, "--to-schema-datamodel", schema, "--script"],
  { encoding: "utf8" },
);
if (diff.status !== 0) {
  console.error("The SQL could not be written. Is the database running, with every migration applied?");
  process.exit(1);
}
mkdirSync(join(dir, name));
writeFileSync(join(dir, name, "migration.sql"), diff.stdout);
console.log(`Written, not applied: prisma/migrations/${name}/migration.sql`);

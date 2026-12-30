// Prisma applies migrations in the order of their folder names. A name dated before an existing
// one would run too early on a new database, so a new name is always later than all of them.

const stamp = (date: Date) => date.toISOString().replace(/\D/g, "").slice(0, 14);
const dateOf = (s: string) =>
  new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}:${s.slice(12, 14)}Z`);

// Now, or one minute after the latest migration if that one is dated later than now.
export function nextMigrationName(existing: string[], label: string, now = new Date()): string {
  if (!/^[a-z][a-z0-9_]{2,60}$/.test(label)) throw new Error("Use a name like add_comments (lower case, digits and _).");
  const last = existing.map((name) => name.slice(0, 14)).sort().at(-1);
  const wanted = stamp(now);
  return `${last && last >= wanted ? stamp(new Date(dateOf(last).getTime() + 60_000)) : wanted}_${label}`;
}

// What is wrong with the order, given the migrations already applied, in the order they were.
export function migrationOrderProblems(folders: string[], applied: string[]): string[] {
  const problems = folders.filter((name) => !/^\d{14}_\w+$/.test(name)).map((name) => `${name}: not a valid name`);
  for (const [i, name] of applied.entries()) {
    if (i > 0 && name < applied[i - 1]) problems.push(`${name} sorts before ${applied[i - 1]}, which was applied first`);
  }
  const last = [...applied].sort().at(-1) ?? "";
  for (const name of folders) {
    if (!applied.includes(name) && name < last) problems.push(`${name} is new but sorts before ${last}`);
  }
  return problems;
}

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Guard: a table the browser is meant to use must carry an explicit GRANT to `authenticated`.
//
// Why it exists. Migration 043 created public.workout_block_scores with RLS and four per-user
// policies but no GRANT. On this project a new table gets no default privileges for the signed-in
// role, so every browser read and write was refused with 42501 before any policy was consulted
// (fixed by 046). RLS only narrows a privilege; it never supplies one. This test reads
// migrations/*.sql and fails when a migration creates a table in `public`, enables RLS and writes
// a policy that is not limited to service_role, but neither that migration nor a later one grants
// anything on the table to `authenticated` (or PUBLIC), and the table is not in the allow-lists
// below. Tables created in migrations/archive/ are not looked at (the folder is not scanned).
//
// What the parser does NOT understand (it is a line-of-defence, not a SQL parser):
//   - Only text outside comments, string literals and dollar-quoted bodies is read, so a table
//     created, or a grant issued, inside a DO block, a function body or EXECUTE is invisible.
//   - Nested /* */ comments, E'..' escape strings and psql meta-commands are not handled.
//   - A column-level grant (GRANT SELECT (col) ON t ...) counts as a grant on the table.
//   - REVOKE is ignored, so a later REVOKE that takes the grant back again is not noticed.
//   - ALTER TABLE ... RENAME, SET SCHEMA and CREATE TABLE ... (LIKE ...) are not followed;
//     ALTER DEFAULT PRIVILEGES counts only when it names `ON TABLES` and the role.
//   - GRANT ... ON ALL TABLES IN SCHEMA public covers every table created in the same or an
//     earlier migration; it is not re-evaluated against production state.
//   - It checks the files, not the database. Whether production has the privilege is a separate,
//     read-only query (has_table_privilege), see docs/status.md.

const MIGRATIONS_DIR = fileURLToPath(new URL("../../migrations/", import.meta.url));

// ---------------------------------------------------------------- allow-lists
// Server-only tables: reached only with the service role (or SECURITY DEFINER functions), so no
// client privilege is wanted and RLS stays on as a second lock. This is the list of such tables
// in production (read from the live database, 2026-11-28); only some are created by a file in
// migrations/ today, the rest are named so a later migration cannot trip the guard for them.
const SERVER_ONLY: Record<string, string> = Object.fromEntries(
  [
    "agent_check_tokens",
    "agent_connection_secrets",
    "audit_archive_index",
    "chad_events",
    "idempotency_keys",
    "job_runs",
    "oauth_authorization_requests",
    "oauth_clients",
    "oauth_codes",
    "oauth_device_authorizations",
    "oauth_rate_buckets",
    "oauth_tokens",
  ].map((name) => [name, "server-only: service role only, no authenticated privilege by design"]),
);

// Older tables that predate this guard. Each one is created in a migration without a GRANT and
// works in production today only because the project granted new tables to the client roles by
// default when they were created (013 to 036). They are NOT real problems of the same kind as
// 043, and the guard exists so the list never grows. Grandfathered by name with the reason; the
// production privileges of these tables were not re-checked by the change that added this test
// (judged from the files only), and a stale entry fails the test below.
const LEGACY_DEFAULT_GRANTS = "created before the default privileges stopped, when new tables were granted to the client roles by default; no explicit GRANT in the file";
const LEGACY: Record<string, string> = {
  api_keys: LEGACY_DEFAULT_GRANTS + " (021)",
  api_usage_logs: LEGACY_DEFAULT_GRANTS + " (001)",
  app_events: LEGACY_DEFAULT_GRANTS + " (020)",
  app_settings: LEGACY_DEFAULT_GRANTS + " (001)",
  agent_messages: LEGACY_DEFAULT_GRANTS + " (024)",
  agent_read_status: LEGACY_DEFAULT_GRANTS + " (024)",
  error_logs: LEGACY_DEFAULT_GRANTS + " (009)",
  missed_days: LEGACY_DEFAULT_GRANTS + " (022)",
  push_subscriptions: LEGACY_DEFAULT_GRANTS + " (036)",
  rate_limits: "deny-all policy (USING false), reached only through SECURITY DEFINER functions, no client privilege wanted (019)",
  session_notes: LEGACY_DEFAULT_GRANTS + " (035)",
  tool_call_audit: LEGACY_DEFAULT_GRANTS + " (028)",
  workout_completions: LEGACY_DEFAULT_GRANTS + " (016)",
};

// ---------------------------------------------------------------- the scanner
interface MigrationFile {
  name: string;
  sql: string;
}

interface GrantViolation {
  table: string;
  createdIn: string;
}

// One left-to-right pass so each token kind is recognised in its own context: a `--` inside a
// string is not a comment and an apostrophe inside a comment does not open a string.
const TOKEN = /--[^\n]*|\/\*[\s\S]*?\*\/|\$([A-Za-z_]*)\$[\s\S]*?\$\1\$|'(?:[^']|'')*'|"([^"]*)"/g;

function statementsOf(sql: string): string[] {
  const cleaned = sql.replace(TOKEN, (token: string, _tag: string | undefined, quoted: string | undefined) => {
    if (quoted !== undefined) return quoted.replace(/\s+/g, "_");
    if (token.startsWith("'")) return "''";
    return " ";
  });
  return cleaned
    .split(";")
    .map((statement) => statement.replace(/\s+/g, " ").trim().toLowerCase())
    .filter(Boolean);
}

// `public.x` or `x` are the public schema; any other schema is out of scope for the guard.
function publicTable(schema: string | undefined, name: string): string | null {
  return schema === undefined || schema === "public" ? name : null;
}

const IDENT = "(?:(\\w+)\\.)?(\\w+)";

interface Policy {
  serviceOnly: boolean;
}
interface TableInfo {
  createdIndex: number;
  createdIn: string;
  rls: boolean;
  policies: Policy[];
}
interface Grant {
  index: number;
  table: string | "*";
}

function findUngrantedTables(files: MigrationFile[], allow: Record<string, string> = {}): GrantViolation[] {
  const ordered = [...files].sort((a, b) => a.name.localeCompare(b.name));
  const tables = new Map<string, TableInfo>();
  const grants: Grant[] = [];
  const defaultGrantIndexes: number[] = [];

  ordered.forEach((file, index) => {
    for (const statement of statementsOf(file.sql)) {
      let match = statement.match(new RegExp(`^create (?:unlogged )?table (?:if not exists )?${IDENT}`));
      if (match) {
        const table = publicTable(match[1], match[2]);
        if (table && !tables.has(table)) {
          tables.set(table, { createdIndex: index, createdIn: file.name, rls: false, policies: [] });
        }
        continue;
      }

      match = statement.match(new RegExp(`^drop table (?:if exists )?(.+)$`));
      if (match) {
        for (const part of match[1].replace(/ (cascade|restrict)$/, "").split(",")) {
          const named = part.trim().match(new RegExp(`^${IDENT}$`));
          const table = named && publicTable(named[1], named[2]);
          if (table) tables.delete(table);
        }
        continue;
      }

      match = statement.match(new RegExp(`^alter table (?:if exists )?(?:only )?${IDENT} .*enable row level security`));
      if (match) {
        const table = publicTable(match[1], match[2]);
        if (table && tables.has(table)) tables.get(table)!.rls = true;
        continue;
      }

      match = statement.match(new RegExp(`^create policy \\S+ on ${IDENT}(.*)$`));
      if (match) {
        const table = publicTable(match[1], match[2]);
        if (table && tables.has(table)) {
          // The role list sits before the first parenthesis: `for select to a, b using (...)`.
          const header = match[3].split("(")[0];
          const roles = header.match(/\bto ([\w, ]+?)\s*(?:using|with check|$)/);
          const names = roles ? roles[1].split(",").map((role) => role.trim()) : ["public"];
          tables.get(table)!.policies.push({ serviceOnly: names.length === 1 && names[0] === "service_role" });
        }
        continue;
      }

      match = statement.match(/^alter default privileges .* grant .* on tables to (.+)$/);
      if (match) {
        if (/\b(authenticated|public)\b/.test(match[1])) defaultGrantIndexes.push(index);
        continue;
      }

      match = statement.match(/^grant (.+?) on (.+?) to (.+?)(?: with grant option)?$/);
      if (match) {
        const [, , object, grantees] = match;
        if (!/\b(authenticated|public)\b/.test(grantees)) continue;
        if (/^all tables in schema public$/.test(object)) {
          grants.push({ index, table: "*" });
          continue;
        }
        if (/^(function|procedure|routine|sequence|schema|database|type|domain|language|all )/.test(object)) continue;
        for (const part of object.replace(/^table /, "").split(",")) {
          const named = part.trim().match(new RegExp(`^${IDENT}$`));
          const table = named && publicTable(named[1], named[2]);
          if (table) grants.push({ index, table });
        }
      }
    }
  });

  const violations: GrantViolation[] = [];
  for (const [table, info] of tables) {
    if (!info.rls || !info.policies.some((policy) => !policy.serviceOnly)) continue;
    if (table in allow) continue;
    const granted =
      grants.some((grant) => grant.index >= info.createdIndex && (grant.table === table || grant.table === "*")) ||
      defaultGrantIndexes.some((index) => index <= info.createdIndex);
    if (!granted) violations.push({ table, createdIn: info.createdIn });
  }
  return violations.sort((a, b) => a.table.localeCompare(b.table));
}

function describeViolations(violations: GrantViolation[]): string {
  return violations
    .map(
      (v) =>
        `${v.table} (created in ${v.createdIn}): RLS and a client policy, but no GRANT to authenticated in that or a later migration. ` +
        `Add GRANT SELECT, INSERT, UPDATE, DELETE ON public.${v.table} TO authenticated (only what the app uses), ` +
        `or, if the table is server-only, list it in SERVER_ONLY in this test with the reason.`,
    )
    .join("\n");
}

function readMigrations(): MigrationFile[] {
  // Top level only: migrations/archive/ is history and is not scanned.
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => ({ name: entry.name, sql: readFileSync(join(MIGRATIONS_DIR, entry.name), "utf8") }));
}

const ALLOW = { ...SERVER_ONLY, ...LEGACY };

// ---------------------------------------------------------------- tests
describe("migrations grant privileges to authenticated for client tables", () => {
  const files = readMigrations();

  it("scans the numbered migrations (and not migrations/archive)", () => {
    expect(files.length).toBeGreaterThan(40);
    expect(files.some((file) => file.name === "043-workout-block-scores.sql")).toBe(true);
    expect(files.every((file) => !file.name.includes("/"))).toBe(true);
  });

  it("has no table with RLS and a client policy but no GRANT to authenticated", () => {
    const violations = findUngrantedTables(files, ALLOW);
    expect(violations, describeViolations(violations)).toEqual([]);
  });

  // The regression case for the bug this guard exists for: 043 without 046 must be caught, with
  // the allow-lists applied exactly as in the test above.
  it("would catch workout_block_scores if migration 046 did not exist", () => {
    const without046 = files.filter((file) => !file.name.startsWith("046-"));
    expect(files.length - without046.length).toBe(1);
    const violations = findUngrantedTables(without046, ALLOW);
    expect(violations).toEqual([{ table: "workout_block_scores", createdIn: "043-workout-block-scores.sql" }]);
  });

  it("only allow-lists tables that would otherwise be flagged (no stale LEGACY entries)", () => {
    const flaggedWithoutAllowList = findUngrantedTables(files, SERVER_ONLY).map((v) => v.table);
    expect(Object.keys(LEGACY).sort()).toEqual(flaggedWithoutAllowList.sort());
    for (const [table, reason] of Object.entries(ALLOW)) {
      expect(reason.length, `${table} needs a reason`).toBeGreaterThan(10);
    }
  });
});

describe("findUngrantedTables", () => {
  const table = `
    CREATE TABLE public.notes (id uuid PRIMARY KEY, user_id uuid);
    ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "own notes" ON public.notes FOR SELECT USING (user_id = auth.uid());
  `;
  const flagged = (...files: MigrationFile[]) => findUngrantedTables(files).map((v) => v.table);

  it("flags a client table with no grant anywhere", () => {
    expect(flagged({ name: "001-a.sql", sql: table })).toEqual(["notes"]);
  });

  it("accepts a grant to authenticated in the same file, in a later file, and with TABLE and multiple tables", () => {
    expect(flagged({ name: "001-a.sql", sql: table + "GRANT SELECT, INSERT ON public.notes TO authenticated;" })).toEqual([]);
    expect(
      flagged({ name: "001-a.sql", sql: table }, { name: "002-b.sql", sql: "GRANT SELECT ON TABLE other, notes TO anon, authenticated;" }),
    ).toEqual([]);
  });

  it("does not accept a grant to anon only, to service_role only, or on a function", () => {
    expect(flagged({ name: "001-a.sql", sql: table + "GRANT SELECT ON public.notes TO anon;" })).toEqual(["notes"]);
    expect(flagged({ name: "001-a.sql", sql: table + "GRANT ALL ON public.notes TO service_role;" })).toEqual(["notes"]);
    expect(flagged({ name: "001-a.sql", sql: table + "GRANT EXECUTE ON FUNCTION notes() TO authenticated;" })).toEqual(["notes"]);
  });

  it("does not accept a grant that comes in an earlier file than the table", () => {
    expect(flagged({ name: "001-a.sql", sql: "GRANT SELECT ON public.notes TO authenticated;" }, { name: "002-b.sql", sql: table })).toEqual(["notes"]);
  });

  it("accepts a blanket grant on all tables in schema public, and default privileges set earlier", () => {
    expect(flagged({ name: "001-a.sql", sql: table + "GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;" })).toEqual([]);
    expect(
      flagged(
        { name: "001-a.sql", sql: "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO authenticated;" },
        { name: "002-b.sql", sql: table },
      ),
    ).toEqual([]);
  });

  it("ignores a table whose policies are all TO service_role, a table without RLS, and one without a policy", () => {
    const serviceOnly = table.replace("FOR SELECT USING", "FOR ALL TO service_role USING");
    expect(flagged({ name: "001-a.sql", sql: serviceOnly })).toEqual([]);
    expect(flagged({ name: "001-a.sql", sql: table.replace("ENABLE ROW LEVEL SECURITY", "FORCE ROW LEVEL SECURITY") })).toEqual([]);
    expect(flagged({ name: "001-a.sql", sql: table.replace(/CREATE POLICY[^;]*;/, "") })).toEqual([]);
  });

  it("flags a mixed table (one service_role policy, one client policy)", () => {
    const mixed = table + `CREATE POLICY svc ON public.notes FOR ALL TO service_role USING (true);`;
    expect(flagged({ name: "001-a.sql", sql: mixed })).toEqual(["notes"]);
  });

  it("reads schema-qualified and unqualified names, skips other schemas and dropped tables", () => {
    expect(flagged({ name: "001-a.sql", sql: table.replace(/public\./g, "") })).toEqual(["notes"]);
    expect(flagged({ name: "001-a.sql", sql: table.replace(/public\./g, "private.") })).toEqual([]);
    expect(flagged({ name: "001-a.sql", sql: table }, { name: "002-b.sql", sql: "DROP TABLE IF EXISTS public.notes CASCADE;" })).toEqual([]);
  });

  it("ignores text in comments, string literals and dollar-quoted bodies", () => {
    const commented = `-- CREATE TABLE public.ghost (id int);\n/* ALTER TABLE ghost ENABLE ROW LEVEL SECURITY; */\n` +
      `SELECT 'CREATE TABLE ghost (a int); -- not a comment';\nDO $do$ BEGIN EXECUTE 'CREATE TABLE ghost2 (a int)'; END $do$;`;
    expect(flagged({ name: "001-a.sql", sql: commented })).toEqual([]);
    // an apostrophe inside a comment does not swallow the statements after it
    expect(flagged({ name: "001-a.sql", sql: "-- doesn't matter\n" + table })).toEqual(["notes"]);
  });

  it("honours the allow-list", () => {
    expect(findUngrantedTables([{ name: "001-a.sql", sql: table }], { notes: "server-only" })).toEqual([]);
  });
});

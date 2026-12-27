import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');

function readMigration(name: string) {
  return readFileSync(join(root, 'migrations', name), 'utf8');
}

function functionBody(sql: string, fnName: string) {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${fnName}`);
  expect(start, `missing ${fnName}`).toBeGreaterThanOrEqual(0);
  const end = sql.indexOf('$$;', start);
  return sql.slice(start, end === -1 ? undefined : end);
}

describe('IDOR guards in SQL (slice 2.5)', () => {
  it('accept_group_invite and get_agent_messages call _require_self', () => {
    const sql = readMigration('027-rpc-idor-fixes.sql');
    expect(functionBody(sql, 'accept_group_invite')).toContain('PERFORM _require_self(p_user_id)');
    expect(functionBody(sql, 'get_agent_messages')).toContain('PERFORM _require_self(p_user_id)');
  });

  it('get_error_logs requires is_admin(auth.uid())', () => {
    const sql = readMigration('027-rpc-idor-fixes.sql');
    expect(functionBody(sql, 'get_error_logs')).toMatch(/is_admin\(auth\.uid\(\)\)/);
  });

  it('search_users no longer takes a spoofable current_user_id', () => {
    const sql = readMigration('034-stranger-safe.sql');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION search_users(search_term text)');
    expect(sql).toContain('v_uid := auth.uid()');
    expect(functionBody(sql, 'search_users')).not.toContain('current_user_id');
  });

  it('settings/key RPCs reject non-admin authenticated callers', () => {
    const sql = readMigration('034-stranger-safe.sql');
    for (const name of ['get_app_setting', 'get_global_llm_api_key', 'get_llm_api_key_for_provider']) {
      const body = functionBody(sql, name);
      expect(body).toContain("auth.role() <> 'service_role'");
      expect(body).toContain('is_admin(auth.uid())');
      expect(body).toContain('forbidden');
    }
  });

  it('a buddy sees a name and a picture, never the profile row, sets, maxes or e-mail (050)', () => {
    const sql = readMigration('050-buddies-name-and-picture.sql');
    for (const policy of [
      '"Users can view buddy profiles" ON public.profiles',
      '"Users can view gym member profiles" ON public.profiles',
      '"View gym buddy maxes" ON public.user_maxes',
      '"view_gym_buddy_maxes" ON public.user_maxes',
      '"View gym buddy logs" ON public.workout_logs',
      '"view_gym_buddy_logs" ON public.workout_logs',
    ]) expect(sql).toContain(`DROP POLICY IF EXISTS ${policy}`);
    expect(sql).not.toContain('p.email');
    // A later migration must not open them again.
    const later = readdirSync(join(root, 'migrations')).filter((name) => name > '050-z');
    for (const name of later) {
      expect(readMigration(name), name).not.toMatch(/CREATE POLICY[^;]*ON (public\.)?profiles[^;]*(buddy_requests|gym_members)/i);
    }
  });

  it('group links go through the invite functions, and a skip reason is not shared (051)', () => {
    const sql = readMigration('051-group-links-and-skip-reasons.sql');
    expect(sql).toContain('DROP POLICY IF EXISTS "buddy_requests_insert" ON public.buddy_requests');
    expect(sql).toContain('DROP POLICY IF EXISTS "buddy_requests_update" ON public.buddy_requests');
    expect(sql).toContain('REVOKE INSERT, UPDATE ON public.buddy_requests FROM anon, authenticated');
    expect(sql).toContain('DROP POLICY IF EXISTS "Users view gym missed days" ON public.missed_days');
    const start = sql.indexOf('CREATE OR REPLACE FUNCTION public.get_gym_skipped_days');
    const body = sql.slice(start, sql.indexOf('$function$;', start));
    expect(body).toContain('gm.user_id = auth.uid()');
    expect(body).not.toContain('reason');
  });

  it('nobody can add themselves to a gym or change a role (052)', () => {
    const sql = readMigration('052-gym-membership-writes.sql');
    expect(sql).toContain('DROP POLICY IF EXISTS "gym_members_insert" ON public.gym_members');
    expect(sql).toContain('REVOKE INSERT, UPDATE ON public.gym_members FROM anon, authenticated');
    for (const name of readdirSync(join(root, 'migrations')).filter((file) => file > '052-z')) {
      expect(readMigration(name), name).not.toMatch(/GRANT[^;]*(INSERT|UPDATE|ALL)[^;]*ON (TABLE )?(public\.)?(gym_members|buddy_requests)\b/i);
    }
  });

  it('an anonymous caller cannot create a gym (053)', () => {
    const sql = readMigration('053-create-user-gym-signed-in-only.sql');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.create_user_gym(uuid, text) FROM PUBLIC, anon');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.create_user_gym(uuid, text) TO authenticated, service_role');
  });

  it("a program's private notes are not readable from the browser (054)", () => {
    const reopensNotes = (sql: string) => sql.replace(/^--.*$/gm, '').split(';').some((statement) => {
      const grant = statement.match(/GRANT\s+(.*?)\s+ON\s+(.*?)\s+TO\b/is);
      if (!grant || !/SELECT|ALL/i.test(grant[1]) || !/\bworkout_programs\b|ALL TABLES/i.test(grant[2])) return false;
      return !grant[1].includes('(') || /ai_notes/i.test(grant[1]);
    });
    const sql = readMigration('054-private-program-notes.sql').replace(/^--.*$/gm, '');
    expect(sql).toContain('REVOKE SELECT ON public.workout_programs FROM authenticated');
    expect(sql.match(/GRANT SELECT \(([^)]*)\)/)?.[1]).not.toContain('ai_notes');
    for (const name of readdirSync(join(root, 'migrations')).filter((file) => file > '054-z')) {
      expect(reopensNotes(readMigration(name)), name).toBe(false);
    }
    for (const grant of [
      'GRANT SELECT ON public.workout_programs TO authenticated;',
      'GRANT ALL ON TABLE workout_programs TO authenticated;',
      'GRANT SELECT (id, ai_notes) ON public.workout_programs TO authenticated;',
      'GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;',
    ]) expect(reopensNotes(grant), grant).toBe(true);
    expect(reopensNotes('GRANT SELECT (id, created_at) ON public.workout_programs TO authenticated;')).toBe(false);
  });
});

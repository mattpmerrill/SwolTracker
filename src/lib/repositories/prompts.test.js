import { describe, it, expect } from 'vitest';
import { createPromptsRepo } from './prompts';
import { createMockSupabase } from '../../test/mockSupabase';

describe('promptsRepo', () => {
  it('createPromptTemplate returns the new id', async () => {
    const sb = createMockSupabase();
    sb.respond('rpc.create_prompt_template', { data: 't1', error: null });
    const repo = createPromptsRepo(sb);
    const id = await repo.createPromptTemplate('weekly', 'desc', 'body');
    expect(id).toBe('t1');
  });
});

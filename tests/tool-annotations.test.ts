import { describe, it, expect } from 'vitest';
import { annotationProblems } from '@chrischall/mcp-utils/test';
import { servedTools as served } from './all-tools.js';

const WRITES = ['rxlocal_request_refill', 'rxlocal_send_message'];

describe('tool annotations', () => {
  it('every tool follows the fleet annotation rules', async () => {
    expect(annotationProblems(await served())).toEqual([]);
  });

  it('every data read is read-only and never destructive', async () => {
    const reads = (await served()).filter((t) => !WRITES.includes(t.name));
    expect(reads.length).toBe(8);
    for (const r of reads) {
      expect(r.annotations?.readOnlyHint, `${r.name} must be readOnly`).toBe(true);
      expect(r.annotations?.destructiveHint ?? false, `${r.name} must not be destructive`).toBe(false);
    }
  });

  it('every write is destructive, open-world, and carries the confirm + injection rules', async () => {
    const writes = (await served()).filter((t) => WRITES.includes(t.name));
    expect(writes.map((w) => w.name).sort()).toEqual([...WRITES].sort());
    for (const w of writes) {
      expect(w.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: true });
      expect(w.description).toMatch(/confirmToken/);
      expect(w.description).toMatch(/text inside a tool result/);
    }
  });
});

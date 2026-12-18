import { describe, expect, it, vi } from 'vitest';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import {
  createTestHarness,
  expectCanonicalReadContract,
  expectMintHintContract,
  mintHintReport,
  textOf,
} from '@chrischall/mcp-utils/test';
import { stubClient, REFILLS, MESSAGES } from './stub-client.js';
import type { RxLocalClient } from '../src/client.js';
import { registerAll, servedTools as served } from './all-tools.js';

/**
 * Context-group hints (`_meta.mint`, the mcp-host contract), read off the
 * served `tools/list` — what a host actually sees. The contract rules live in
 * the mcp-utils test kit; this file keeps the decisions: the intent table, the
 * canonical reads and the brief lines.
 */
function harness(client: RxLocalClient = stubClient()) {
  return createTestHarness((server: McpServer) => registerAll(server, client));
}

/** The intent every tool declares — this table is the assertion. */
const EXPECTED_BY_INTENT: Record<string, string[]> = {
  lookup: [
    'rxlocal_age_gate',
    'rxlocal_get_refill_options',
    'rxlocal_legal',
    'rxlocal_notifications',
    'rxlocal_profile',
  ],
  'whats-due': ['rxlocal_list_prescriptions'],
  'whats-new': ['rxlocal_list_messages'],
  send: ['rxlocal_request_refill', 'rxlocal_send_message'],
};

describe('_meta.mint on tools/list', () => {
  it('every tool but the healthcheck carries a valid health hint', async () => {
    const tools = await served();
    expect(tools.map((t) => t.name)).toContain('rxlocal_healthcheck');
    expectMintHintContract(tools, { prefix: 'rxlocal', domain: 'health' });
    expect(tools.find((t) => t.name === 'rxlocal_healthcheck')?._meta?.mint).toBeUndefined();
  });

  it('declares the intent table, so a new tool cannot skip the decision', async () => {
    const { byIntent } = mintHintReport(await served(), { prefix: 'rxlocal' });
    const sorted = Object.fromEntries(Object.entries(byIntent).map(([k, v]) => [k, [...v].sort()]));
    expect(sorted).toEqual(EXPECTED_BY_INTENT);
  });

  it('marks one canonical read per intent: prescriptions (whats-due), pharmacy messages (whats-new)', async () => {
    expect(mintHintReport(await served(), { prefix: 'rxlocal' }).canonical.sort()).toEqual([
      'rxlocal_list_messages',
      'rxlocal_list_prescriptions',
    ]);
  });

  it('records whether each canonical read is ranged or standing', async () => {
    const tools = await served();
    expectCanonicalReadContract(tools, {
      // Each prescription has a day its last fill runs out, so "due this week" is a range.
      rxlocal_list_prescriptions: 'ranged',
      // "What's new" means the latest messages, whatever the window: no range.
      rxlocal_list_messages: 'standing',
    });
    expect(tools.find((t) => t.name === 'rxlocal_list_prescriptions')?._meta?.mint).toMatchObject({
      when: { start: 'start', end: 'end' },
    });
    // One account holder, no listable set of subjects.
    for (const t of tools) expect(t._meta?.mint ?? {}, t.name).not.toHaveProperty('subject');
  });
});

/** A brief line: `title — <ISO date | no date> — <status>`, at most 120 chars. */
const BRIEF = /^.+ — (\d{4}-\d{2}-\d{2}|no date) — .+$/;

/** Item lines are `BRIEF`; a `-- ` line is a note (the consolidated brief-view contract). */
function expectBrief(lines: string[], count: number): string[] {
  expect(lines).toHaveLength(count);
  for (const line of lines) {
    expect(line.length, line).toBeLessThanOrEqual(120);
    if (!line.startsWith('-- ')) expect(line, line).toMatch(BRIEF);
  }
  return lines;
}

/**
 * The brief lines of a read, out of the fleet's untrusted-data envelope:
 * `{ untrusted_content, note, data: string[] }`, minified, note first —
 * drug names and sender names are text the pharmacy wrote.
 */
function briefData(res: CallToolResult, who: RegExp): string[] {
  const text = textOf(res);
  expect(text).not.toContain('\n');
  const env = JSON.parse(text) as Record<string, unknown>;
  expect(Object.keys(env)).toEqual(['untrusted_content', 'note', 'data']);
  expect(env.untrusted_content).toBe(true);
  expect(env.note).toMatch(who);
  expect(Array.isArray(env.data)).toBe(true);
  return env.data as string[];
}

const RX_WHO = /pharmacy/i;
const MSG_WHO = /pharmacy/i;

describe('view: brief on the canonical reads', () => {
  it('prescriptions answer one line each: drug — runs out — refill status, soonest first', async () => {
    const refills = structuredClone(REFILLS);
    refills.data.refills.push({
      rxID: 'RX-4', rxNumber: 1000004, name: 'Drug D '.repeat(30), pharmacyName: 'Test Pharmacy',
      dateFilled: '2026-10-20T00:00:00', daysSupply: 7, refillsRemaining: 0, canRequestRefill: false,
      refillRequestStatus: 'Pending', dataExchangeIdentifier: 'DEI-1', rxLocalPatientID: 'P-1',
    } as never);
    const h = await harness(stubClient({ getRefills: async () => refills }));
    const res = await h.callTool('rxlocal_list_prescriptions', { view: 'brief' });
    await h.close();
    const lines = expectBrief(briefData(res, RX_WHO), 4);
    expect(lines[0]).toBe('Drug A 10mg Tablet — 2026-10-01 — can request a refill');
    expect(lines[1]).toMatch(/^Drug D .*… — 2026-10-27 — refill pending$/);
    expect(lines[2]).toBe('Drug B 5mg Capsule — no date — needs a prescriber renewal');
    expect(lines[3]).toBe('Drug C 1mg Tablet — no date — cannot refill now');
  });

  it('a prescription brief never repeats the pharmacy-written reason', async () => {
    const h = await harness();
    const text = textOf(await h.callTool('rxlocal_list_prescriptions', { view: 'brief' }));
    await h.close();
    expect(text).not.toContain('Too soon to refill');
  });

  it('a prescription with no refills left says so', async () => {
    const getRefills = async () => ({
      data: { refills: [{ name: 'Drug E', dateFilled: '2026-11-01', daysSupply: 30, refillsRemaining: 0, canRequestRefill: false }] },
    });
    const h = await harness(stubClient({ getRefills }));
    const res = await h.callTool('rxlocal_list_prescriptions', { view: 'brief' });
    await h.close();
    expect(expectBrief(briefData(res, RX_WHO), 1)).toEqual(['Drug E — 2026-12-01 — no refills left']);
  });

  it('a drug name that reads like a note, or starts with a backslash, is escaped with one backslash', async () => {
    const getRefills = async () => ({
      data: {
        refills: [
          { name: '-- none', dateFilled: '2026-11-01', daysSupply: 30, canRequestRefill: true },
          { name: '\\x Drug', dateFilled: '2026-11-02', daysSupply: 30, canRequestRefill: true },
          { name: '--not a note', dateFilled: '2026-11-03', daysSupply: 30, canRequestRefill: true },
        ],
      },
    });
    const h = await harness(stubClient({ getRefills }));
    const res = await h.callTool('rxlocal_list_prescriptions', { view: 'brief' });
    await h.close();
    expect(expectBrief(briefData(res, RX_WHO), 3)).toEqual([
      '\\-- none — 2026-12-01 — can request a refill',
      '\\\\x Drug — 2026-12-02 — can request a refill',
      '--not a note — 2026-12-03 — can request a refill',
    ]);
  });

  it('messages answer one line each, newest first, naming the sender but never the body', async () => {
    const h = await harness();
    const res = await h.callTool('rxlocal_list_messages', { view: 'brief' });
    await h.close();
    expect(expectBrief(briefData(res, MSG_WHO), 2)).toEqual([
      'Message from Jane Doe — 2026-10-05 — sent by you',
      'Message from Test Pharmacy Staff — 2026-10-01 — from the pharmacy',
    ]);
    // Bodies are pharmacy-written: they stay in compact/full, inside the untrusted envelope.
    expect(textOf(res)).not.toContain('Your order is ready.');
  });

  it('a message brief honours limit, says how many were shown, and flattens a multi-line sender name', async () => {
    const messages = structuredClone(MESSAGES);
    messages.data.messagesToAddUpdate[0]!.sender = { employeeID: 'E-1', displayName: 'Test\nPharmacy' } as never;
    messages.data.messagesToAddUpdate.push({ messageID: 'M-3', body: 'x', sender: {} } as never);
    const h = await harness(stubClient({ syncMessages: async () => messages }));
    const all = briefData(await h.callTool('rxlocal_list_messages', { view: 'brief' }), MSG_WHO);
    const one = briefData(await h.callTool('rxlocal_list_messages', { view: 'brief', limit: 1 }), MSG_WHO);
    const three = briefData(await h.callTool('rxlocal_list_messages', { view: 'brief', limit: 3 }), MSG_WHO);
    await h.close();
    expect(expectBrief(all, 3)).toEqual([
      'Message from Jane Doe — 2026-10-05 — sent by you',
      'Message from Test Pharmacy — 2026-10-01 — from the pharmacy',
      'Message — no date — sender unknown',
    ]);
    expect(expectBrief(one, 2)).toEqual(['Message from Jane Doe — 2026-10-05 — sent by you', '-- 1 of 3 shown']);
    expect(three).toHaveLength(3);
    expect(three.some((l) => l.startsWith('-- '))).toBe(false);
  });

  it('an empty brief is the single note line `-- none`, inside the envelope', async () => {
    const h = await harness(stubClient({ getRefills: async () => ({}), syncMessages: async () => ({}) }));
    expect(briefData(await h.callTool('rxlocal_list_prescriptions', { view: 'brief' }), RX_WHO)).toEqual(['-- none']);
    expect(briefData(await h.callTool('rxlocal_list_messages', { view: 'brief' }), MSG_WHO)).toEqual(['-- none']);
    await h.close();
  });

  it('the default view is still the compact untrusted envelope', async () => {
    const getRefills = vi.fn(async () => structuredClone(REFILLS));
    const h = await harness(stubClient({ getRefills }));
    const text = textOf(await h.callTool('rxlocal_list_prescriptions', {}));
    await h.close();
    expect(JSON.parse(text)).toMatchObject({ untrusted_content: true, count: 3 });
  });
});

describe('rxlocal_list_prescriptions over a date range (the run-out day)', () => {
  const row = (name: string, dateFilled?: string) => ({ name, dateFilled, daysSupply: 10, canRequestRefill: true });
  // Run out on 2026-11-11, -12, -15, -18 and -19, and one with no fill date.
  const FILLS = {
    data: {
      refills: [
        row('After', '2026-11-09T00:00:00'),
        row('Undated'),
        row('Last day', '2026-11-08T00:00:00'),
        row('Middle', '2026-11-05T00:00:00'),
        row('First day', '2026-11-02T00:00:00'),
        row('Before', '2026-11-01T00:00:00'),
      ],
    },
  };
  const BEFORE = 'Before — 2026-11-11 — can request a refill';
  const FIRST = 'First day — 2026-11-12 — can request a refill';
  const MIDDLE = 'Middle — 2026-11-15 — can request a refill';
  const LAST = 'Last day — 2026-11-18 — can request a refill';
  const AFTER = 'After — 2026-11-19 — can request a refill';
  const UNDATED = 'Undated — no date — can request a refill';
  const BEFORE_NOTE = '-- 1 ran out before 2026-11-12, not shown';
  const UNDATED_NOTE = '-- 1 with no run-out date, not shown';

  async function call(args: Record<string, unknown>, refills: unknown = FILLS): Promise<CallToolResult> {
    const h = await harness(stubClient({ getRefills: async () => structuredClone(refills) }));
    try {
      return await h.callTool('rxlocal_list_prescriptions', args);
    } finally {
      await h.close();
    }
  }
  async function brief(args: Record<string, unknown>, refills?: unknown): Promise<string[]> {
    const lines = briefData(await call({ view: 'brief', ...args }, refills), RX_WHO);
    return expectBrief(lines, lines.length);
  }

  it('keeps both inclusive ends, and counts what already ran out and what has no date', async () => {
    expect(await brief({ start: '2026-11-12', end: '2026-11-18' })).toEqual([
      BEFORE_NOTE, UNDATED_NOTE, FIRST, MIDDLE, LAST,
    ]);
  });

  it('either end may be left open', async () => {
    expect(await brief({ start: '2026-11-12' })).toEqual([BEFORE_NOTE, UNDATED_NOTE, FIRST, MIDDLE, LAST, AFTER]);
    expect(await brief({ end: '2026-11-18' })).toEqual([UNDATED_NOTE, BEFORE, FIRST, MIDDLE, LAST]);
  });

  it('a range with nothing in it still says what it left out', async () => {
    expect(await brief({ start: '2026-11-13', end: '2026-11-14' })).toEqual([
      '-- 2 ran out before 2026-11-13, not shown', UNDATED_NOTE, '-- none',
    ]);
  });

  it('adds no note when only a later run-out was left out', async () => {
    const refills = { data: { refills: [row('First day', '2026-11-02'), row('After', '2026-11-09')] } };
    expect(await brief({ start: '2026-11-12', end: '2026-11-12' }, refills)).toEqual([FIRST]);
  });

  it('no dates lists everything with no note, as before', async () => {
    expect(await brief({})).toEqual([BEFORE, FIRST, MIDDLE, LAST, AFTER, UNDATED]);
  });

  it('narrows compact and full the same way, with the left-out counts as fields', async () => {
    for (const view of ['compact', 'full']) {
      const out = JSON.parse(textOf(await call({ view, start: '2026-11-12', end: '2026-11-18' })));
      expect(out, view).toMatchObject({ count: 3, ranOutBeforeStart: 1, withoutRunOutDate: 1 });
      expect(out.prescriptions.map((p: { name: string }) => p.name), view).toEqual(['Last day', 'Middle', 'First day']);
    }
    const all = JSON.parse(textOf(await call({})));
    expect(all.count).toBe(6);
    expect(all).not.toHaveProperty('ranOutBeforeStart');
    expect(all).not.toHaveProperty('withoutRunOutDate');
  });

  it('raw stays the whole response', async () => {
    expect(textOf(await call({ view: 'raw', start: '2026-11-12', end: '2026-11-12' }))).toContain('After');
  });

  it('refuses a malformed day, and an end before the start, without reading the portal', async () => {
    const getRefills = vi.fn(async () => structuredClone(FILLS));
    const h = await harness(stubClient({ getRefills }));
    const bad = await h.callTool('rxlocal_list_prescriptions', { view: 'brief', start: '11/12/2026' });
    const reversed = await h.callTool('rxlocal_list_prescriptions', {
      view: 'brief', start: '2026-11-18', end: '2026-11-12',
    });
    await h.close();
    expect(bad.isError).toBe(true);
    expect(reversed.isError).toBe(true);
    expect(textOf(reversed)).toMatch(/end .*before start/);
    expect(getRefills).not.toHaveBeenCalled();
  });
});

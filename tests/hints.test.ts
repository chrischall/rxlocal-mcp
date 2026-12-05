import { describe, expect, it, vi } from 'vitest';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import {
  createTestHarness,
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

  it('every canonical read accepts view: brief and names no subject or range', async () => {
    for (const t of (await served()).filter((x) => (x._meta?.mint as { canonical?: boolean } | undefined)?.canonical)) {
      const props = (t.inputSchema as { properties?: Record<string, { enum?: unknown[] }> }).properties;
      expect(props?.view?.enum, t.name).toContain('brief');
      // One account holder, no listable set of subjects; neither read takes a range.
      expect(t._meta!.mint, t.name).not.toHaveProperty('subject');
      expect(t._meta!.mint, t.name).not.toHaveProperty('when');
    }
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

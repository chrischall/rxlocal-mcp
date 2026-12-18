/**
 * Context-group hints, published on each tool as `_meta.mint` (the mcp-host
 * contract, held in `@chrischall/mcp-utils/mint`). Every tool here is in the
 * `health` group. No tool names a `subject` (one signed-in account holder, no
 * listable set of people to fan out over). Of the two canonical reads, the
 * prescriptions are RANGED (`when`: the day the last fill runs out) and the
 * messages are STANDING (the latest ones, so no `when`).
 */
import { mintMeta } from '@chrischall/mcp-utils/mint';

/** `_meta` for an RxLocal tool: `healthMeta('whats-due', { canonical: true })`. */
export const healthMeta = mintMeta('health');

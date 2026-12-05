/**
 * Context-group hints, published on each tool as `_meta.mint` (the mcp-host
 * contract, held in `@chrischall/mcp-utils/mint`). Every tool here is in the
 * `health` group. No tool names a `subject` (one signed-in account holder, no
 * listable set of people to fan out over) or a `when` (neither canonical read
 * takes a range).
 */
import { mintMeta } from '@chrischall/mcp-utils/mint';

/** `_meta` for an RxLocal tool: `healthMeta('whats-due', { canonical: true })`. */
export const healthMeta = mintMeta('health');

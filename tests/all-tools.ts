import type { McpServer } from '@modelcontextprotocol/server';
import { listRegisteredTools, type ListedTool } from '@chrischall/mcp-utils/test';
import type { RxLocalClient } from '../src/client.js';
import { registerProfileTools } from '../src/tools/profile.js';
import { registerAgeTools } from '../src/tools/age.js';
import { registerNotificationTools } from '../src/tools/notifications.js';
import { registerLegalTools } from '../src/tools/legal.js';
import { registerPrescriptionTools } from '../src/tools/prescriptions.js';
import { registerRefillTools } from '../src/tools/refills.js';
import { registerMessageTools } from '../src/tools/messages.js';
import { registerComposeTools } from '../src/tools/compose.js';
import { registerHealthcheckTools } from '../src/tools/healthcheck.js';
import { stubClient } from './stub-client.js';

/** Every registrar src/index.ts serves, on one server, against `client`. */
export function registerAll(server: McpServer, client: RxLocalClient = stubClient()): void {
  registerProfileTools(server, client);
  registerAgeTools(server, client);
  registerNotificationTools(server, client);
  registerLegalTools(server, client);
  registerPrescriptionTools(server, client);
  registerRefillTools(server, client);
  registerMessageTools(server, client);
  registerComposeTools(server, client);
  registerHealthcheckTools(server, client);
}

/** The full served `tools/list` (annotations, inputSchema and `_meta` included). */
export const servedTools = (): Promise<ListedTool[]> => listRegisteredTools((server) => registerAll(server));

import { join } from 'node:path';
import { defineServerBootSuite } from '@chrischall/mcp-utils/test';

// The npm bin boots with node_modules; the bundle boots alone, as the .mcpb
// runtime does, so an eager import of an external dep would crash at load.
defineServerBootSuite({
  root: join(import.meta.dirname, '..'),
  minTools: 10,
  mustInclude: [
    'rxlocal_healthcheck',
    'rxlocal_list_prescriptions',
    'rxlocal_list_messages',
    'rxlocal_request_refill',
    'rxlocal_send_message',
  ],
  env: { RXLOCAL_DISABLE_FETCHPROXY: '1' },
});

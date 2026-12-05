import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import {
  checkManifestRoster,
  checkPackaging,
  checkReleaseFiles,
} from '@chrischall/mcp-utils/test';
import { servedTools } from './all-tools.js';

const root = join(import.meta.dirname, '..');

describe('packaging', () => {
  it('package.json, plugin, .mcp.json, server.json and manifest.json pass the publish invariants', () => {
    expect(checkPackaging({ root, requireFiles: ['server.json', '.mcp.json', '.claude-plugin'] })).toEqual([]);
  });

  it('every version-bearing file is registered with release-please and matches package.json', () => {
    expect(checkReleaseFiles({ root, versionFiles: ['src/version.ts'] })).toEqual([]);
  });

  it('manifest.json lists exactly the served tools', async () => {
    const registered = await servedTools();
    expect(checkManifestRoster({ root, registered, readme: true, prefix: 'rxlocal' })).toEqual([]);
  });
});

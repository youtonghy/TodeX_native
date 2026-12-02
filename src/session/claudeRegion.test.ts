import { ProtocolCommandError } from './commands';
import { claudeRegionCapability, claudeRegionError } from './claudeRegion';

describe('claudeRegionError', () => {
  it('reads a turn.failed payload', () => {
    expect(claudeRegionError({ code: 'CLAUDE_REGION_UNSUPPORTED', region: 'CN', message: 'x' })).toEqual({ kind: 'unsupported', region: 'CN' });
    expect(claudeRegionError({ code: 'CLAUDE_REGION_UNVERIFIED' })).toEqual({ kind: 'unverified' });
    expect(claudeRegionError({ code: 'PROVIDER_UNAVAILABLE' })).toBeUndefined();
    expect(claudeRegionError(null)).toBeUndefined();
  });

  it('takes the region from a rejected command message, and refuses one that is not a region code', () => {
    const error = new ProtocolCommandError('[CLAUDE_REGION_UNSUPPORTED] Claude Code is not available in the detected region (RU)', 'rejected', 'id', 'CLAUDE_REGION_UNSUPPORTED');
    expect(claudeRegionError(error)).toEqual({ kind: 'unsupported', region: 'RU' });
    expect(claudeRegionError({ code: 'CLAUDE_REGION_UNSUPPORTED', region: '<b>' })).toEqual({ kind: 'unsupported' });
  });
});

describe('claudeRegionCapability', () => {
  it('blocks Claude Code on a backend without the preflight', () => {
    expect(claudeRegionCapability('codex', [])).toBeUndefined();
    expect(claudeRegionCapability('claude-code', [])).toBe('unverified');
    expect(claudeRegionCapability('claude-code', [{ id: 'claude-code', capabilities: {} }])).toBe('upgrade');
    expect(claudeRegionCapability('claude-code', [{ id: 'claude-code', capabilities: { claudeRegionPreflight: true } }])).toBeUndefined();
  });
});

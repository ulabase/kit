import { describe, expect, it, vi } from 'vitest';
import { invite, updateMemberAppRoles } from '../../index';

const apiBaseUrl = 'https://abc123.ulabase.app';

function bodyOf(transport: ReturnType<typeof vi.fn>): unknown {
  const [, init] = transport.mock.calls[0]!;
  return JSON.parse((init as RequestInit).body as string);
}

describe('updateMemberAppRoles', () => {
  it('patches /auth/member-role with the application roles only, leaving the role as it is', async () => {
    const transport = vi.fn(async () => new Response(null, { status: 200 }));
    await updateMemberAppRoles({ apiBaseUrl, transport }, 'bob@example.com', ['manager', 'reviewer']);

    expect(transport).toHaveBeenCalledWith(`${apiBaseUrl}/auth/member-role`, expect.objectContaining({ method: 'PATCH' }));
    expect(bodyOf(transport)).toEqual({ email: 'bob@example.com', appRoles: ['manager', 'reviewer'] });
  });

  it('sends an empty array to remove them all', async () => {
    const transport = vi.fn(async () => new Response(null, { status: 200 }));
    await updateMemberAppRoles({ apiBaseUrl, transport }, 'bob@example.com', []);

    expect(bodyOf(transport)).toEqual({ email: 'bob@example.com', appRoles: [] });
  });
});

describe('invite', () => {
  it('sends only email and role when nothing else is given, as before', async () => {
    const transport = vi.fn(async () => new Response(null, { status: 201 }));
    await invite({ apiBaseUrl, transport }, 'bob@example.com', 'member');

    expect(bodyOf(transport)).toEqual({ email: 'bob@example.com', role: 'member' });
  });

  it('carries the application roles the member gets on acceptance', async () => {
    const transport = vi.fn(async () => new Response(null, { status: 201 }));
    await invite({ apiBaseUrl, transport }, 'bob@example.com', 'member', undefined, ['manager']);

    expect(bodyOf(transport)).toEqual({ email: 'bob@example.com', role: 'member', appRoles: ['manager'] });
  });

  it('carries locale and application roles together', async () => {
    const transport = vi.fn(async () => new Response(null, { status: 201 }));
    await invite({ apiBaseUrl, transport }, 'bob@example.com', 'owner', 'it', ['billing-contact']);

    expect(bodyOf(transport)).toEqual({ email: 'bob@example.com', role: 'owner', locale: 'it', appRoles: ['billing-contact'] });
  });
});

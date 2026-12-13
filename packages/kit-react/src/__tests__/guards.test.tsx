import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as kit from '@ulabase/kit';
import { AuthGuard, PublicGuard, RhAuthProvider, useAuth } from '../index';

vi.mock('@ulabase/kit');

const config = { apiBaseUrl: 'https://abc123.ulabase.app' };
const user = { _id: 'a@b.com', roles: ['user'] } as kit.UserInfo;

function tree(initial: string) {
  return (
    <RhAuthProvider config={config}>
      <MemoryRouter initialEntries={[initial]}>
        <Routes>
          <Route path="/" element={<div>HOME</div>} />
          <Route path="/app" element={<AuthGuard><div>PROTECTED</div></AuthGuard>} />
          <Route path="/auth/login" element={<PublicGuard><div>LOGIN</div></PublicGuard>} />
        </Routes>
      </MemoryRouter>
    </RhAuthProvider>
  );
}

function signedIn() {
  vi.mocked(kit.getToken).mockReturnValue('tok');
  vi.mocked(kit.checkSession).mockResolvedValue(user);
  vi.mocked(kit.getTeams).mockResolvedValue([]);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(kit.getToken).mockReturnValue(null);
});

describe('AuthGuard', () => {
  it('redirects to /auth/login when unauthenticated', async () => {
    render(tree('/app'));
    await waitFor(() => screen.getByText('LOGIN'));
    expect(screen.queryByText('PROTECTED')).toBeNull();
  });

  it('remembers the address it turned away', async () => {
    render(tree('/app'));
    await waitFor(() => screen.getByText('LOGIN'));
    expect(kit.rememberReturnUrl).toHaveBeenCalledWith('/app');
  });

  it('renders children when authenticated', async () => {
    signedIn();
    render(tree('/app'));
    await waitFor(() => screen.getByText('PROTECTED'));
  });
});

describe('PublicGuard', () => {
  it('redirects an authenticated user away from login', async () => {
    signedIn();
    render(tree('/auth/login'));
    await waitFor(() => screen.getByText('HOME'));
    expect(screen.queryByText('LOGIN')).toBeNull();
  });

  it('renders children when unauthenticated', async () => {
    render(tree('/auth/login'));
    await waitFor(() => screen.getByText('LOGIN'));
  });
});

function Where() {
  const { search } = useLocation();
  return <div>LOGIN{search}</div>;
}

function Status() {
  const { unavailable } = useAuth();
  return <div>{unavailable ? `UNAVAILABLE ${unavailable.status}` : 'AVAILABLE'}</div>;
}

function treeWithStatus(initial: string) {
  return (
    <RhAuthProvider config={config}>
      <Status />
      <MemoryRouter initialEntries={[initial]}>
        <Routes>
          <Route path="/app" element={<AuthGuard><div>PROTECTED</div></AuthGuard>} />
          <Route path="/auth/login" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </RhAuthProvider>
  );
}

describe('a service that does not answer (#23)', () => {
  it('keeps the user off the sign-in page after a final 429, and says unavailable', async () => {
    vi.mocked(kit.getToken).mockReturnValue('tok');
    vi.mocked(kit.checkSession).mockRejectedValue({ status: 429, message: 'Rate limit exceeded' });
    render(treeWithStatus('/app'));
    await waitFor(() => screen.getByText('UNAVAILABLE 429'));
    expect(screen.queryByText(/LOGIN/)).toBeNull();
    expect(screen.queryByText('PROTECTED')).toBeNull();
  });
});

describe('a session that expires on its own', () => {
  it('goes to the sign-in page with error=session_expired', async () => {
    let expire: () => void = () => {};
    vi.mocked(kit.onSessionExpired).mockImplementation(listener => {
      expire = listener;
      return () => {};
    });
    signedIn();
    render(treeWithStatus('/app'));
    await waitFor(() => screen.getByText('PROTECTED'));

    act(() => expire());

    await waitFor(() => screen.getByText('LOGIN?error=session_expired'));
  });
});

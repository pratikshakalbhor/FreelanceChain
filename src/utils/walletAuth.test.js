import { requestWalletChallenge, verifyWalletChallenge, logoutWalletAuth } from './walletAuth';

jest.mock('../firebase', () => ({ auth: { currentUser: null } }));

const mockSignInWithCustomToken = jest.fn();
const mockSignOut = jest.fn();
jest.mock('firebase/auth', () => ({
  signInWithCustomToken: (...args) => mockSignInWithCustomToken(...args),
  signOut: (...args) => mockSignOut(...args),
}));

describe('walletAuth', () => {
  const originalFetch = global.fetch;
  const originalEnv = process.env.REACT_APP_AUTH_SERVER_URL;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.REACT_APP_AUTH_SERVER_URL = 'http://localhost:8787';
    global.fetch = jest.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalEnv === undefined) delete process.env.REACT_APP_AUTH_SERVER_URL;
    else process.env.REACT_APP_AUTH_SERVER_URL = originalEnv;
  });

  test('requestWalletChallenge posts account/network and returns challenge', async () => {
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ challengeXdr: 'XDR', challengeId: 'CID' }) });
    const res = await requestWalletChallenge('GABC', 'TESTNET');
    expect(res.challengeXdr).toBe('XDR');
    expect(global.fetch).toHaveBeenCalledWith('http://localhost:8787/auth/challenge', expect.objectContaining({ method: 'POST' }));
    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(body).toEqual({ account: 'GABC', network: 'TESTNET' });
  });

  test('requestWalletChallenge surfaces backend unavailable/error', async () => {
    global.fetch.mockRejectedValue(new Error('Network down'));
    await expect(requestWalletChallenge('GABC', 'TESTNET')).rejects.toThrow('Network down');
  });

  test('verifyWalletChallenge rejects missing firebaseToken', async () => {
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ user: { walletAddress: 'GABC' } }) });
    await expect(verifyWalletChallenge({ account: 'GABC', signedChallengeXdr: 'SIGNED', challengeId: 'CID' })).rejects.toThrow(/session token/i);
  });

  test('verifyWalletChallenge signs in with custom token on success', async () => {
    global.fetch.mockResolvedValue({ ok: true, json: async () => ({ firebaseToken: 'TOK', user: { walletAddress: 'GABC', network: 'TESTNET' } }) });
    mockSignInWithCustomToken.mockResolvedValue({ user: { uid: 'u1' } });
    const res = await verifyWalletChallenge({ account: 'GABC', signedChallengeXdr: 'SIGNED', challengeId: 'CID' });
    expect(mockSignInWithCustomToken).toHaveBeenCalled();
    expect(res.user.uid).toBe('u1');
  });

  test('verifyWalletChallenge surfaces backend rejection', async () => {
    global.fetch.mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: 'Invalid signature' }) });
    await expect(verifyWalletChallenge({ account: 'GABC', signedChallengeXdr: 'BAD', challengeId: 'CID' })).rejects.toThrow('Invalid signature');
  });

  test('logoutWalletAuth signs out locally even if backend logout fails', async () => {
    global.fetch.mockRejectedValue(new Error('backend down'));
    mockSignOut.mockResolvedValue();
    await logoutWalletAuth();
    expect(mockSignOut).toHaveBeenCalled();
  });

  test('missing auth server config fails clearly', async () => {
    delete process.env.REACT_APP_AUTH_SERVER_URL;
    await expect(requestWalletChallenge('GABC', 'TESTNET')).rejects.toThrow(/REACT_APP_AUTH_SERVER_URL/i);
  });
});

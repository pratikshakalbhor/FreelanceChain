import '@testing-library/jest-dom';

// Deterministic test-only config (CI has no local .env). App reads this at render time.
// Do not use real secrets here.
if (!process.env.REACT_APP_AUTH_SERVER_URL) {
  process.env.REACT_APP_AUTH_SERVER_URL = 'http://localhost:8787';
}

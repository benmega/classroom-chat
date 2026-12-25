import http from 'node:http';
import { createServer } from 'vite';
import { test, expect } from '@playwright/test';
import config from '../vite.config.js';

// dev-login signs in without a password, so it answers only to this machine. Flask sees every
// request that comes through the Vite dev server as local; the proxy has to tell it who called.

// Stands in for another machine: dev-login does not count it as local, and it is a loopback
// address, so the extra dev server is not open to the network.
const OTHER_MACHINE = '127.0.0.2';

test.describe('a caller on another machine', () => {
  let vite;

  test.beforeAll(async () => {
    // Only the app's proxy, on a server that leaves the dependency cache the other specs use alone
    vite = await createServer({
      configFile: false,
      optimizeDeps: { noDiscovery: true },
      server: { host: OTHER_MACHINE, port: 0, watch: null, proxy: config.server.proxy },
    });
    await vite.listen();
  });

  test.afterAll(() => vite?.close());

  test('is refused through the dev server', async () => {
    const { port } = vite.httpServer.address();
    const response = await new Promise((resolve, reject) => {
      http
        .get({ host: OTHER_MACHINE, port, path: '/api/dev-login?role=admin', localAddress: OTHER_MACHINE }, resolve)
        .on('error', reject);
    });
    response.resume();

    expect(response.statusCode).toBe(403);
  });
});

test('a caller on this machine is signed in through the dev server', async ({ request }) => {
  const login = await request.post('/api/dev-login', { data: { role: 'student' } });
  expect(login.status()).toBe(200);

  const { data } = await (await request.get('/user/api/auth/status')).json();
  expect(data.user.username).toBe('blossomstudent01');
});

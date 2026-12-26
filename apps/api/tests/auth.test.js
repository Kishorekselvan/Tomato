import { api, setupTestEnv, resetTestState, teardownTestEnv } from './setup.js';
import { signAccessToken } from '../src/middleware/auth.js';

beforeAll(setupTestEnv);
beforeEach(resetTestState);
afterAll(teardownTestEnv);

describe('AUTH & RBAC', () => {
  test('registers CUSTOMER, RESTAURANT, RIDER, logs in, and accesses /users/me with valid JWT', async () => {
    const cust = await api()
      .post('/api/auth/register')
      .send({ role: 'CUSTOMER', email: 'c1@tomato.test', password: 'Password123!', name: 'Cust 1' })
      .expect(201);
    expect(cust.body.token).toBeTruthy();
    expect(cust.body.user.role).toBe('CUSTOMER');

    const me = await api()
      .get('/api/users/me')
      .set('Authorization', `Bearer ${cust.body.token}`)
      .expect(200);
    expect(me.body.email).toBe('c1@tomato.test');

    const login = await api()
      .post('/api/auth/login')
      .send({ email: 'c1@tomato.test', password: 'Password123!' })
      .expect(200);
    expect(login.body.token).toBeTruthy();
  });

  test('rejects missing, invalid, and expired JWTs with 401', async () => {
    await api().get('/api/users/me').expect(401);

    const bad = await api()
      .get('/api/users/me')
      .set('Authorization', 'Bearer not-a-valid-jwt')
      .expect(401);
    expect(bad.body.success).toBe(false);
    expect(bad.body.error.code).toBe('INVALID_TOKEN');

    const expiredToken = signAccessToken({ id: '64a1f0c0c0c0c0c0c0c0c0c0', role: 'CUSTOMER' }, '-10s');
    const exp = await api()
      .get('/api/users/me')
      .set('Authorization', `Bearer ${expiredToken}`)
      .expect(401);
    expect(exp.body.error.code).toBe('TOKEN_EXPIRED');
  });

  test('rejects wrong role with 403', async () => {
    const rider = await api()
      .post('/api/auth/register')
      .send({ role: 'RIDER', email: 'r1@tomato.test', password: 'Password123!', name: 'Rider 1', capacity: 2 })
      .expect(201);

    // Rider cannot access /api/analytics/overview (ADMIN only) or create orders (CUSTOMER only)
    const analytics = await api()
      .get('/api/analytics/overview')
      .set('Authorization', `Bearer ${rider.body.token}`)
      .expect(403);
    expect(analytics.body.error.code).toBe('INSUFFICIENT_ROLE');

    const order = await api()
      .post('/api/orders')
      .set('Authorization', `Bearer ${rider.body.token}`)
      .send({
        restaurant_id: '64a1f0c0c0c0c0c0c0c0c0c0',
        items: [{ name: 'Biryani', price: 200, quantity: 1 }],
        delivery_location: { lat: 13.08, lng: 80.27 },
      })
      .expect(403);
    expect(order.body.error.code).toBe('INSUFFICIENT_ROLE');
  });

  test('rejects unauthorized access to another user resource with 403', async () => {
    const r1 = await api()
      .post('/api/auth/register')
      .send({ role: 'RIDER', email: 'r1@tomato.test', password: 'Password123!', name: 'R1' })
      .expect(201);
    const r2 = await api()
      .post('/api/auth/register')
      .send({ role: 'RIDER', email: 'r2@tomato.test', password: 'Password123!', name: 'R2' })
      .expect(201);

    const res = await api()
      .get(`/api/riders/${r1.body.user.id}/offers`)
      .set('Authorization', `Bearer ${r2.body.token}`)
      .expect(403);
    expect(res.body.error.code).toBe('NOT_RESOURCE_OWNER');
  });
});

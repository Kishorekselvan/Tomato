export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Tomato Live API',
    version: '1.0.0',
    description:
      'Production-style food delivery dispatch, rider assignment, live tracking, Tomato Sense delay intelligence, and AI support API.',
  },
  servers: [{ url: '/' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
  },
  paths: {
    '/health': { get: { summary: 'Liveness probe', responses: { 200: { description: 'OK' } } } },
    '/ready': { get: { summary: 'Readiness probe (MongoDB + Redis)', responses: { 200: { description: 'Ready' }, 503: { description: 'Not ready' } } } },
    '/api/auth/register': {
      post: {
        summary: 'Register a CUSTOMER, RESTAURANT, or RIDER',
        responses: { 201: { description: 'Registered with JWT' }, 409: { description: 'Email taken' } },
      },
    },
    '/api/auth/login': {
      post: {
        summary: 'Authenticate and receive a JWT',
        responses: { 200: { description: 'Authenticated' }, 401: { description: 'Invalid credentials' } },
      },
    },
    '/api/orders': {
      post: {
        summary: 'Create an order (supports Idempotency-Key header)',
        security: [{ bearerAuth: [] }],
        responses: { 201: { description: 'Created in PENDING_PAYMENT' }, 409: { description: 'Idempotency conflict' } },
      },
    },
    '/api/orders/{id}': {
      get: {
        summary: 'Get order details',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Order JSON' }, 404: { description: 'Not found' } },
      },
    },
    '/api/orders/{id}/status': {
      post: {
        summary: 'Transition order state (PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Updated' }, 409: { description: 'Invalid transition' } },
      },
    },
    '/api/orders/{id}/track': {
      get: {
        summary: 'Live order tracking stream (Server-Sent Events)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'SSE stream' } },
      },
    },
    '/api/payments/webhook': {
      post: {
        summary: 'HMAC-SHA256 signed payment webhook (transitions PENDING_PAYMENT -> PLACED)',
        parameters: [{ name: 'X-Signature', in: 'header', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Processed' }, 401: { description: 'Invalid or expired signature' } },
      },
    },
    '/api/riders/{id}/location': {
      post: {
        summary: 'Ingest rider GPS ping into Redis GEO + presence',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Accepted' } },
      },
    },
    '/api/riders/{id}/offers': {
      get: {
        summary: 'List pending dispatch offers for rider',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Pending offers' } },
      },
    },
    '/api/riders/{id}/offers/{offerId}/accept': {
      post: {
        summary: 'Atomically accept a dispatch offer',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'offerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'Assigned' }, 409: { description: 'Expired or unavailable' } },
      },
    },
    '/api/support/ask': {
      post: {
        summary: 'AI-powered customer support with grounded tool calling',
        security: [{ bearerAuth: [] }],
        responses: { 200: { description: 'Grounded support response' } },
      },
    },
    '/api/analytics/overview': {
      get: {
        summary: 'Tomato Sense operations dashboard overview (ADMIN)',
        security: [{ bearerAuth: [] }],
        responses: { 200: { description: 'Metrics, active orders, riders, delays, dispatch decisions' } },
      },
    },
    '/api/eval/actors': {
      post: {
        summary: 'Provision evaluation actors (when ENABLE_EVAL_ENDPOINT=true)',
        responses: { 201: { description: 'Actors and JWTs' } },
      },
    },
  },
};

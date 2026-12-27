const errorResponse = {
  description: 'Error response',
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/ErrorResponse' },
    },
  },
};

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Tomato Live API',
    version: '1.0.0',
    description:
      'Production-style food delivery dispatch, rider assignment, live tracking, Tomato Sense delay intelligence, and AI support API.\n\n' +
      '### Realtime Socket.IO\n' +
      '- Authenticate via `auth: { token: "<JWT>" }` or `Authorization: Bearer <JWT>`.\n' +
      '- Subscribe to an order room: emit `order:subscribe` with `{ orderId }` (room `order:<orderId>`). Re-sync on reconnect via `order:resync`.\n' +
      '- Rider room: `rider:<riderId>`; Restaurant room: `restaurant:<restaurantId>`; Operations room: `ops` (ADMIN only).\n' +
      '- Events: `order.snapshot`, `order.status.updated`, `dispatch.offer.created`, `dispatch.offer.expired`, `rider.assigned`, `rider.location.updated`, `eta.updated`, `order.delayed`, `order.delivered`.\n\n' +
      '### SSE (`GET /api/orders/:id/track`)\n' +
      '- Emits initial `event: order.snapshot` followed by live `id: <eventId>\\nevent: <type>\\ndata: <json>` frames.',
  },
  servers: [{ url: '/' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      GeoPoint: {
        type: 'object',
        required: ['lat', 'lng'],
        properties: {
          lat: { type: 'number', minimum: -90, maximum: 90, example: 13.0827 },
          lng: { type: 'number', minimum: -180, maximum: 180, example: 80.2707 },
        },
      },
      ErrorResponse: {
        type: 'object',
        required: ['success', 'error'],
        properties: {
          success: { type: 'boolean', example: false },
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: { type: 'string', example: 'INVALID_ORDER_TRANSITION' },
              message: { type: 'string', example: 'This order transition is not permitted.' },
              details: { type: 'object' },
            },
          },
        },
      },
      Order: {
        type: 'object',
        required: ['id', 'status', 'total'],
        properties: {
          id: { type: 'string', example: '676c1f2a9c0e1b0012345678' },
          status: {
            type: 'string',
            enum: ['PENDING_PAYMENT', 'PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'],
          },
          total: { type: 'number', example: 450 },
          currency: { type: 'string', example: 'INR' },
          customer_id: { type: 'string' },
          restaurant_id: { type: 'string' },
          rider_id: { type: 'string', nullable: true },
          eta_minutes: { type: 'number', nullable: true },
        },
      },
      CreateOrderRequest: {
        type: 'object',
        required: ['restaurant_id', 'items', 'delivery_location'],
        properties: {
          restaurant_id: { type: 'string' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              required: ['name', 'quantity'],
              properties: {
                menu_item_id: { type: 'string' },
                name: { type: 'string', example: 'Masala Dosa' },
                price: { type: 'number', example: 150 },
                quantity: { type: 'integer', minimum: 1, example: 3 },
              },
            },
          },
          delivery_location: { $ref: '#/components/schemas/GeoPoint' },
        },
      },
      PaymentWebhookRequest: {
        type: 'object',
        required: ['id', 'type', 'data'],
        properties: {
          id: { type: 'string', example: 'event_123' },
          type: { type: 'string', enum: ['payment.succeeded', 'payment.failed'] },
          data: {
            type: 'object',
            required: ['order_id', 'amount'],
            properties: {
              order_id: { type: 'string' },
              amount: { type: 'number', example: 450 },
              currency: { type: 'string', example: 'INR' },
            },
          },
        },
      },
      LocationPingRequest: {
        type: 'object',
        required: ['lat', 'lng'],
        properties: {
          lat: { type: 'number', minimum: -90, maximum: 90, example: 13.0827 },
          lng: { type: 'number', minimum: -180, maximum: 180, example: 80.2707 },
          heading: { type: 'number', minimum: 0, maximum: 360, example: 90 },
          speed: { type: 'number', minimum: 0, maximum: 200, example: 25 },
          timestamp: { type: 'string', format: 'date-time' },
        },
      },
      RiderOffersResponse: {
        type: 'object',
        properties: {
          offers: {
            type: 'array',
            items: {
              type: 'object',
              required: ['offer_id', 'order_id'],
              properties: {
                offer_id: { type: 'string' },
                order_id: { type: 'string' },
              },
            },
          },
        },
      },
      SupportAskRequest: {
        type: 'object',
        required: ['question', 'order_id'],
        properties: {
          question: { type: 'string', example: 'Where is my order?' },
          order_id: { type: 'string' },
        },
      },
      EvalActorsRequest: {
        type: 'object',
        properties: {
          riders: { type: 'integer', default: 100 },
          restaurants: { type: 'integer', default: 10 },
          customers: { type: 'integer', default: 100 },
          near: { $ref: '#/components/schemas/GeoPoint' },
          rider_capacity: { type: 'integer', default: 2 },
        },
      },
    },
  },
  paths: {
    '/health': { get: { summary: 'Liveness probe', responses: { 200: { description: 'OK' } } } },
    '/ready': {
      get: {
        summary: 'Readiness probe (MongoDB + Redis)',
        responses: { 200: { description: 'Ready' }, 503: { description: 'Not ready' } },
      },
    },
    '/api/auth/register': {
      post: {
        summary: 'Register a CUSTOMER, RESTAURANT, or RIDER',
        responses: { 201: { description: 'Registered with JWT' }, 400: errorResponse, 409: errorResponse },
      },
    },
    '/api/auth/login': {
      post: {
        summary: 'Authenticate and receive a JWT',
        responses: { 200: { description: 'Authenticated' }, 401: errorResponse },
      },
    },
    '/api/orders': {
      post: {
        summary: 'Create an order (Roles: CUSTOMER, ADMIN). Requires Idempotency-Key header.',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            required: true,
            schema: { type: 'string', minLength: 1, maxLength: 128 },
          },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateOrderRequest' } } },
        },
        responses: {
          201: { description: 'Order created in PENDING_PAYMENT', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } },
          200: { description: 'Idempotent replay of original order', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } },
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          409: errorResponse,
        },
      },
    },
    '/api/orders/{id}': {
      get: {
        summary: 'Get order details (owner CUSTOMER/RESTAURANT/assigned RIDER or ADMIN)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Order JSON', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } },
          401: errorResponse,
          403: errorResponse,
          404: errorResponse,
        },
      },
    },
    '/api/orders/{id}/status': {
      post: {
        summary: 'Transition order state (PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED / CANCELLED)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['status'],
                properties: {
                  status: { type: 'string', enum: ['ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'] },
                  reason: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'Updated' }, 400: errorResponse, 403: errorResponse, 409: errorResponse },
      },
    },
    '/api/orders/{id}/track': {
      get: {
        summary: 'Live order tracking stream (Server-Sent Events). Accepts Bearer header or ?token=.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'token', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'text/event-stream with order.snapshot and live events' }, 401: errorResponse, 403: errorResponse },
      },
    },
    '/api/payments/webhook': {
      post: {
        summary: 'HMAC-SHA256 signed payment webhook (transitions PENDING_PAYMENT -> PLACED)',
        parameters: [
          {
            name: 'X-Signature',
            in: 'header',
            required: true,
            description: 't=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>',
            schema: { type: 'string' },
          },
        ],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/PaymentWebhookRequest' } } },
        },
        responses: { 200: { description: 'Processed (or idempotent duplicate)' }, 400: errorResponse, 401: errorResponse, 409: errorResponse, 422: errorResponse },
      },
    },
    '/api/riders/{id}/location': {
      post: {
        summary: 'Atomically ingest rider GPS ping into Redis GEO + presence (Roles: RIDER self, ADMIN)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/LocationPingRequest' } } },
        },
        responses: { 200: { description: 'Accepted' }, 400: errorResponse, 401: errorResponse, 403: errorResponse },
      },
    },
    '/api/riders/{id}/offers': {
      get: {
        summary: 'List pending dispatch offers for rider (Roles: RIDER self, ADMIN)',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'Pending offers', content: { 'application/json': { schema: { $ref: '#/components/schemas/RiderOffersResponse' } } } },
          401: errorResponse,
          403: errorResponse,
        },
      },
    },
    '/api/riders/{id}/offers/{offerId}/accept': {
      post: {
        summary: 'Atomically accept a dispatch offer (Roles: RIDER self, ADMIN)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'offerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'Assigned' }, 401: errorResponse, 403: errorResponse, 409: errorResponse },
      },
    },
    '/api/support/ask': {
      post: {
        summary: 'Tomato Intelligence Engine customer support (Roles: CUSTOMER owner, ADMIN)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/SupportAskRequest' } } },
        },
        responses: { 200: { description: 'Deterministic tool-grounded support response' }, 401: errorResponse, 403: errorResponse },
      },
    },
    '/api/analytics/overview': {
      get: {
        summary: 'Tomato Sense operations dashboard overview (Role: ADMIN)',
        security: [{ bearerAuth: [] }],
        responses: { 200: { description: 'Metrics, active orders, riders, delays, dispatch decisions' }, 401: errorResponse, 403: errorResponse },
      },
    },
    '/api/eval/actors': {
      post: {
        summary: 'Provision evaluation actors (enabled when ENABLE_EVAL_ENDPOINT=true)',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/EvalActorsRequest' } } },
        },
        responses: { 201: { description: 'Actors and JWTs' }, 404: errorResponse },
      },
    },
  },
};

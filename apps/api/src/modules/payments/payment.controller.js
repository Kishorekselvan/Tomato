import { paymentService, verifyWebhookSignature } from './payment.service.js';
import { webhookSchema } from './payment.validation.js';
import { Errors } from '../../shared/errors.js';

export const paymentController = {
  webhook: async (req, res) => {
    const signatureHeader = req.get('X-Signature') || req.get('x-signature');
    // Verify HMAC-SHA256 signature and timestamp replay window BEFORE schema validation
    // so forged requests never probe schema details.
    verifyWebhookSignature({ header: signatureHeader, rawBody: req.rawBody });

    const parsed = webhookSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      throw Errors.badRequest(
        'INVALID_WEBHOOK_PAYLOAD',
        'Webhook payload validation failed.',
        parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }

    const result = await paymentService.handleWebhook({
      signatureHeader,
      rawBody: req.rawBody,
      event: parsed.data,
      signatureVerified: true,
    });
    res.json(result);
  },
};

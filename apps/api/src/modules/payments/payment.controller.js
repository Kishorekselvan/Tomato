import { paymentService } from './payment.service.js';

export const paymentController = {
  webhook: async (req, res) => {
    const result = await paymentService.handleWebhook({
      signatureHeader: req.get('X-Signature') || req.get('x-signature'),
      rawBody: req.rawBody,
      event: req.body,
    });
    res.json(result);
  },
};

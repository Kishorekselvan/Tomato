import { riderService } from './rider.service.js';
import { dispatchService } from '../dispatch/dispatch.service.js';

export const riderController = {
  get: async (req, res) => res.json(await riderService.getProfile(req.params.id)),
  updateLocation: async (req, res) => res.json(await riderService.updateLocation(req.user, req.params.id, req.body)),
  listOffers: async (req, res) => res.json(await riderService.listPendingOffers(req.user, req.params.id)),
  acceptOffer: async (req, res) =>
    res.json(await dispatchService.acceptOffer(req.user, req.params.id, req.params.offerId)),
  rejectOffer: async (req, res) =>
    res.json(await dispatchService.rejectOffer(req.user, req.params.id, req.params.offerId)),
};

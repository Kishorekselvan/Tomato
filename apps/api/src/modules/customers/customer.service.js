import { Errors } from '../../shared/errors.js';
import { customerRepository } from './customer.repository.js';

export function presentCustomer(c) {
  return { id: String(c._id), name: c.name, phone: c.phone ?? null, address: c.address?.lat !== undefined ? c.address : null };
}

export const customerService = {
  async get(id) {
    const c = await customerRepository.findById(id);
    if (!c) throw Errors.notFound('Customer');
    return presentCustomer(c);
  },
  async update(id, patch) {
    const set = {};
    if (patch.name) set.name = patch.name;
    if (patch.phone) set.phone = patch.phone;
    if (patch.address) set.address = patch.address;
    const c = await customerRepository.updateById(id, set);
    if (!c) throw Errors.notFound('Customer');
    return presentCustomer(c);
  },
};

import { Customer } from './customer.model.js';

export const customerRepository = {
  create: (doc, session) => Customer.create([doc], { session }).then(([c]) => c),
  insertMany: (docs, session) => Customer.insertMany(docs, { session, ordered: false }),
  findById: (id) => Customer.findById(id).lean(),
  updateById: (id, set) => Customer.findByIdAndUpdate(id, { $set: set }, { new: true, runValidators: true }).lean(),
};

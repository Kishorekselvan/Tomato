import { Rider } from './rider.model.js';

export const riderRepository = {
  create: (doc, session) => Rider.create([doc], { session }).then(([r]) => r),
  insertMany: (docs, session) => Rider.insertMany(docs, { session, ordered: false }),
  findById: (id, session) => Rider.findById(id, null, { session }).lean(),
  findByIds: (ids) => Rider.find({ _id: { $in: ids } }).lean(),
  listAll: () => Rider.find({}).lean(),
  updateLastKnownLocation: (id, loc) =>
    Rider.updateOne({ _id: id }, { $set: { lastKnownLocation: loc } }),
};

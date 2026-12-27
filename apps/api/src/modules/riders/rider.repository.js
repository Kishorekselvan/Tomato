import { Rider } from './rider.model.js';

export const riderRepository = {
  create: (doc, session) => Rider.create([doc], { session }).then(([r]) => r),
  insertMany: (docs, session) => Rider.insertMany(docs, { session, ordered: false }),
  findById: (id, session) => Rider.findById(id, null, { session }).lean(),
  findByIds: (ids) => Rider.find({ _id: { $in: ids } }).lean(),
  listAll: () => Rider.find({}).lean(),

  /**
   * Conditional snapshot update: never lets a delayed or older GPS ping
   * overwrite a newer lastKnownLocation in MongoDB.
   */
  updateLastKnownLocation: (id, { lat, lng, at, ts }) =>
    Rider.updateOne(
      {
        _id: id,
        $or: [
          { 'lastKnownLocation.ts': null },
          { 'lastKnownLocation.ts': { $exists: false } },
          { 'lastKnownLocation.ts': { $lt: ts } },
        ],
      },
      { $set: { lastKnownLocation: { lat, lng, at, ts } } },
    ),
};

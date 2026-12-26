import { Restaurant } from './restaurant.model.js';

export const restaurantRepository = {
  create: (doc, session) => Restaurant.create([doc], { session }).then(([r]) => r),
  insertMany: (docs, session) => Restaurant.insertMany(docs, { session, ordered: false }),
  findById: (id) => Restaurant.findById(id).lean(),
  findByIds: (ids) => Restaurant.find({ _id: { $in: ids } }).lean(),
  list: ({ limit = 50, skip = 0 } = {}) => Restaurant.find({ isOpen: true }).skip(skip).limit(limit).lean(),
  updateById: (id, set) => Restaurant.findByIdAndUpdate(id, { $set: set }, { new: true, runValidators: true }).lean(),
};

import { User } from './user.model.js';

export const userRepository = {
  findByEmailWithPassword: (email) => User.findOne({ email: email.toLowerCase() }).select('+passwordHash').lean(),
  findById: (id) => User.findById(id).lean(),
  create: (doc, session) => User.create([doc], { session }).then(([u]) => u),
  insertMany: (docs, session) => User.insertMany(docs, { session, ordered: false }),
};

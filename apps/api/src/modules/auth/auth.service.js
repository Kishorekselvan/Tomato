import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { ROLES } from '#shared/constants/index.js';
import { env } from '../../config/env.js';
import { runInTransaction } from '../../config/database.js';
import { Errors } from '../../shared/errors.js';
import { signAccessToken } from '../../middleware/auth.js';
import { userRepository } from '../users/user.repository.js';
import { presentUser } from '../users/user.service.js';
import { customerRepository } from '../customers/customer.repository.js';
import { restaurantRepository } from '../restaurants/restaurant.repository.js';
import { riderRepository } from '../riders/rider.repository.js';

// Constant-time-ish dummy hash so unknown emails take as long as wrong passwords.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 4);

export async function createProfile(role, id, input, session) {
  switch (role) {
    case ROLES.CUSTOMER:
      return customerRepository.create({ _id: id, name: input.name, phone: input.phone, address: input.address }, session);
    case ROLES.RESTAURANT:
      return restaurantRepository.create(
        {
          _id: id,
          name: input.name,
          location: input.location,
          address: input.address,
          avgPrepMinutes: input.avgPrepMinutes,
          menu: input.menu,
        },
        session,
      );
    case ROLES.RIDER:
      return riderRepository.create({ _id: id, name: input.name, capacity: input.capacity }, session);
    default:
      return null;
  }
}

export const authService = {
  async register(input) {
    const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_ROUNDS);
    const id = new mongoose.Types.ObjectId();
    try {
      const user = await runInTransaction(async (session) => {
        const u = await userRepository.create(
          { _id: id, email: input.email, passwordHash, role: input.role, name: input.name },
          session,
        );
        await createProfile(input.role, id, input, session);
        return u;
      });
      return { user: presentUser(user), token: signAccessToken({ id, role: input.role }) };
    } catch (err) {
      if (err.code === 11000) throw Errors.conflict('EMAIL_TAKEN', 'An account with this email already exists.');
      throw err;
    }
  },

  async login({ email, password }) {
    const user = await userRepository.findByEmailWithPassword(email);
    const ok = await bcrypt.compare(password, user?.passwordHash || DUMMY_HASH);
    if (!user || !ok || !user.active) throw Errors.unauthorized('Invalid email or password.', 'INVALID_CREDENTIALS');
    return { user: presentUser(user), token: signAccessToken({ id: user._id, role: user.role }) };
  },
};

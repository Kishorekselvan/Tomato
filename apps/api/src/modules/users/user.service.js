import { Errors } from '../../shared/errors.js';
import { userRepository } from './user.repository.js';

export function presentUser(u) {
  return { id: String(u._id), email: u.email, name: u.name, role: u.role, active: u.active, created_at: u.createdAt };
}

export const userService = {
  async getById(id) {
    const user = await userRepository.findById(id);
    if (!user) throw Errors.notFound('User');
    return presentUser(user);
  },
};

import {
  type UpdateProfileRequest,
  profileConflictMessage
} from '@/contracts/update-profile';
import { BadRequestError } from '@/errors';
import type { IUserRepository } from '@/repositories/user/IUserRepository';
import type { Profile, UserSchema } from '@/schemas';

// In-memory user store for AuthService and route specs; seed Users via the
// constructor.
export class FakeUserRepository implements IUserRepository {
  constructor(private readonly users: UserSchema[] = []) {}

  async findByUsername(username: string): Promise<UserSchema | null> {
    return this.users.find(user => user.username === username) ?? null;
  }

  async createPasswordUser(
    username: string,
    passwordHash: string
  ): Promise<UserSchema | null> {
    if (this.users.some(user => user.username === username)) return null;
    const user: UserSchema = {
      id: `user-${this.users.length + 1}`,
      name: null,
      email: null,
      username,
      password: passwordHash,
      avatarUrl: null
    };
    this.users.push(user);
    return user;
  }

  async updateProfile(
    userId: string,
    profile: UpdateProfileRequest
  ): Promise<Profile> {
    const taken = this.users.find(
      user =>
        user.id !== userId &&
        (user.username === profile.username ||
          (profile.email !== null && user.email === profile.email))
    );
    if (taken) {
      throw new BadRequestError(
        profileConflictMessage(taken, profile.username)
      );
    }
    const user = this.users.find(candidate => candidate.id === userId);
    if (!user) {
      throw new Error(`No User ${userId}; seed it through the constructor`);
    }
    Object.assign(user, profile);
    const { password: _password, ...saved } = user;
    return saved;
  }
}

/**
 * A user store where another sign-up claims `username` between AuthService's
 * check and its insert: the lookup misses, then the insert hits the taken name.
 *
 * @example
 * new AuthService(new UsernameClaimedMidSignUpRepository('caveman'), sessions);
 */
export class UsernameClaimedMidSignUpRepository extends FakeUserRepository {
  constructor(private readonly claimedUsername: string) {
    super([
      {
        id: 'racer',
        name: null,
        email: null,
        username: claimedUsername,
        password: 'racer-hash',
        avatarUrl: null
      }
    ]);
  }

  override async findByUsername(username: string): Promise<UserSchema | null> {
    if (username === this.claimedUsername) return null;
    return super.findByUsername(username);
  }
}

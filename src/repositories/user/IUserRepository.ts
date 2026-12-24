import type { UpdateProfileRequest } from '@/contracts/update-profile';
import type { Profile, UserSchema } from '@/schemas';

export type IUserRepository = {
  findByUsername(username: string): Promise<UserSchema | null>;
  // Insert a password User. null when the username is already taken, including
  // by a sign-up that raced this one past the caller's own check.
  createPasswordUser(
    username: string,
    passwordHash: string
  ): Promise<UserSchema | null>;
  // Save a User's profile. Throws BadRequestError when another User already
  // holds the username or email.
  updateProfile(
    userId: string,
    profile: UpdateProfileRequest
  ): Promise<Profile>;
};

export type UserRole = 'admin' | 'dispatcher';

export interface AuthenticatedUser {
  userId: string;
  email: string;
  tenantId: string;
  role: UserRole;
}

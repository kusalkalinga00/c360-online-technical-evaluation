import { JwtService } from '@nestjs/jwt';
import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let userModel: any;
  let jwtService: JwtService;

  beforeEach(() => {
    userModel = {
      create: jest.fn(),
      findOne: jest.fn(),
    };
    jwtService = new JwtService({ secret: 'test-secret' });
    service = new AuthService(userModel, jwtService);
  });

  it('registers a user with a hashed password bound to a tenant', async () => {
    userModel.create.mockImplementation(async (doc: any) => ({ _id: 'abc123', ...doc }));

    const result = await service.register('a@b.com', 'password123', 'tenant-1', 'dispatcher');

    expect(result).toEqual({
      id: 'abc123',
      email: 'a@b.com',
      tenantId: 'tenant-1',
      role: 'dispatcher',
    });

    const stored = userModel.create.mock.calls[0][0];
    expect(stored.tenantId).toBe('tenant-1');
    expect(stored.role).toBe('dispatcher');
    expect(stored.passwordHash).not.toBe('password123');
    await expect(bcrypt.compare('password123', stored.passwordHash)).resolves.toBe(true);
  });

  it('signs the tenant and role into the access token', async () => {
    const passwordHash = await bcrypt.hash('correct-password', 4);
    userModel.findOne.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: '1',
        email: 'a@b.com',
        passwordHash,
        tenantId: 'tenant-1',
        role: 'admin',
      }),
    });

    const { accessToken } = await service.login('a@b.com', 'correct-password');

    expect(jwtService.verify(accessToken)).toMatchObject({
      sub: '1',
      email: 'a@b.com',
      tenantId: 'tenant-1',
      role: 'admin',
    });
  });

  it('rejects login for a user without a tenant', async () => {
    const passwordHash = await bcrypt.hash('correct-password', 4);
    userModel.findOne.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: '1',
        email: 'a@b.com',
        passwordHash,
        role: 'admin',
      }),
    });

    await expect(service.login('a@b.com', 'correct-password')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('throws on login with unknown email', async () => {
    userModel.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await expect(service.login('nope@b.com', 'x')).rejects.toThrow(UnauthorizedException);
  });

  it('throws on login with wrong password', async () => {
    const passwordHash = await bcrypt.hash('correct-password', 4);
    userModel.findOne.mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        _id: '1',
        email: 'a@b.com',
        passwordHash,
        tenantId: 'tenant-1',
        role: 'admin',
      }),
    });
    await expect(service.login('a@b.com', 'wrong-password')).rejects.toThrow(
      UnauthorizedException,
    );
  });
});

import { IsEmail, IsIn, IsOptional, IsString, MinLength } from 'class-validator';

export class RegisterDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(8)
  password: string;

  // Tenant admins may provision either role. The default is the least
  // privileged one.
  @IsOptional()
  @IsIn(['admin', 'dispatcher'])
  role?: 'admin' | 'dispatcher';
}

export class LoginDto {
  @IsEmail()
  email: string;

  @IsString()
  password: string;
}

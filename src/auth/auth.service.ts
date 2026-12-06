import {
  ConflictException,
  Injectable,
  OnModuleInit,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { UserDocument } from '../users/schemas/user.schema';
import { UsersService } from '../users/users.service';
import { JwtPayload } from './auth.types';
import { GoogleAuthDto } from './dto/google-auth.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';

interface GoogleTokenInfo {
  aud?: string;
  email?: string;
  email_verified?: string | boolean;
  exp?: string;
  sub?: string;
}

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly saltRounds: number;
  private readonly googleClientId: string;
  // Valid bcrypt hash used when the email is unknown, so login always
  // spends the same time whether or not the account exists.
  private dummyHash = '';

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    configService: ConfigService,
  ) {
    const rounds = Number(configService.get('BCRYPT_SALT_ROUNDS'));
    this.saltRounds = Number.isInteger(rounds) && rounds >= 4 ? rounds : 10;
    this.googleClientId =
      configService.get<string>('GOOGLE_CLIENT_ID')?.trim() ?? '';
  }

  async onModuleInit() {
    this.dummyHash = await bcrypt.hash(
      randomBytes(16).toString('hex'),
      this.saltRounds,
    );
  }

  async register(dto: RegisterDto) {
    const email = dto.email.toLowerCase().trim();

    if (await this.usersService.findByEmail(email)) {
      throw new ConflictException('Email is already in use');
    }

    const password_hash = await bcrypt.hash(dto.password, this.saltRounds);

    const user = await this.usersService.create({
      email,
      password_hash,
      role: 'user', // public signups are never admin
      ...(dto.first_name?.trim() ? { first_name: dto.first_name.trim() } : {}),
      ...(dto.last_name?.trim() ? { last_name: dto.last_name.trim() } : {}),
      ...(dto.organization?.trim()
        ? { organization: dto.organization.trim() }
        : {}),
    });

    return this.buildAuthResponse(user);
  }

  async login(dto: LoginDto) {
    const email = dto.email.toLowerCase().trim();
    const user = await this.usersService.findByEmail(email);

    // One bcrypt compare in every case, real hash or dummy
    const isValid = await bcrypt.compare(
      dto.password,
      user?.password_hash ?? this.dummyHash,
    );

    if (!user || !isValid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    return this.buildAuthResponse(user);
  }

  async loginWithGoogle(dto: GoogleAuthDto) {
    if (!this.googleClientId) {
      throw new ServiceUnavailableException(
        'Google authentication is not configured on the server',
      );
    }

    const tokenInfo = await this.verifyGoogleIdToken(dto.id_token);
    const email = tokenInfo.email?.toLowerCase().trim();
    const isEmailVerified =
      tokenInfo.email_verified === true || tokenInfo.email_verified === 'true';

    if (
      !email ||
      !isEmailVerified ||
      tokenInfo.aud !== this.googleClientId
    ) {
      throw new UnauthorizedException('Invalid Google credentials');
    }

    let user = await this.usersService.findByEmail(email);
    if (!user) {
      const password_hash = await bcrypt.hash(
        randomBytes(32).toString('hex'),
        this.saltRounds,
      );
      user = await this.usersService.create({
        email,
        password_hash,
        role: 'user',
      });
    }

    return this.buildAuthResponse(user);
  }

  private async verifyGoogleIdToken(idToken: string): Promise<GoogleTokenInfo> {
    const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
    let response: Response;
    try {
      response = await fetch(url);
    } catch {
      throw new UnauthorizedException('Unable to verify Google token');
    }

    if (!response.ok) {
      throw new UnauthorizedException('Invalid Google credentials');
    }

    return (await response.json()) as GoogleTokenInfo;
  }

  private async buildAuthResponse(user: UserDocument) {
    const id = user._id.toString();
    const payload: JwtPayload = { sub: id, email: user.email, role: user.role };

    const access_token = await this.jwtService.signAsync(payload);

    const fullName = [user.first_name, user.last_name]
      .filter(Boolean)
      .join(' ')
      .trim();

    return {
      access_token,
      user: {
        id,
        email: user.email,
        role: user.role,
        ...(fullName ? { name: fullName } : {}),
        ...(user.first_name ? { first_name: user.first_name } : {}),
        ...(user.last_name ? { last_name: user.last_name } : {}),
        ...(user.organization ? { organization: user.organization } : {}),
      },
    };
  }
}
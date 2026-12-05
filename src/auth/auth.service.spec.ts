import {
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { Test, TestingModule } from "@nestjs/testing";
import { UsersService } from "../users/users.service";
import { AuthService } from "./auth.service";

describe("AuthService", () => {
  let service: AuthService;
  let usersService: {
    findByEmail: jest.Mock;
    create: jest.Mock;
  };
  let jwtService: {
    signAsync: jest.Mock;
  };
  let configValues: Record<string, string | undefined>;
  const originalFetch = global.fetch;

  async function buildService(overrides: Record<string, string | undefined> = {}) {
    configValues = {
      BCRYPT_SALT_ROUNDS: "4",
      GOOGLE_CLIENT_ID: "test-google-client-id.apps.googleusercontent.com",
      ...overrides,
    };
    usersService = {
      findByEmail: jest.fn(),
      create: jest.fn(),
    };
    jwtService = {
      signAsync: jest.fn().mockResolvedValue("signed-jwt-token"),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: usersService },
        { provide: JwtService, useValue: jwtService },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => configValues[key]),
          },
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    return service;
  }

  beforeEach(async () => {
    await buildService();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it("should be defined", () => {
    expect(service).toBeDefined();
  });

  describe("loginWithGoogle", () => {
    it("throws ServiceUnavailableException when GOOGLE_CLIENT_ID is not configured", async () => {
      await buildService({ GOOGLE_CLIENT_ID: "" });

      await expect(
        service.loginWithGoogle({ id_token: "some-token" }),
      ).rejects.toThrow(ServiceUnavailableException);
    });

    it("throws UnauthorizedException when Google tokeninfo returns non-OK", async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
      } as Response);

      await expect(
        service.loginWithGoogle({ id_token: "bad-token" }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it("throws UnauthorizedException when audience mismatches or email is unverified", async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          aud: "wrong-client-id",
          email: "user@example.com",
          email_verified: "true",
        }),
      } as Response);

      await expect(
        service.loginWithGoogle({ id_token: "wrong-aud-token" }),
      ).rejects.toThrow(UnauthorizedException);

      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          aud: "test-google-client-id.apps.googleusercontent.com",
          email: "user@example.com",
          email_verified: "false",
        }),
      } as Response);

      await expect(
        service.loginWithGoogle({ id_token: "unverified-token" }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it("authenticates an existing user without creating a duplicate", async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          aud: "test-google-client-id.apps.googleusercontent.com",
          email: "Analyst@MercatoIQ.io",
          email_verified: "true",
        }),
      } as Response);

      usersService.findByEmail.mockResolvedValue({
        _id: { toString: () => "user-123" },
        email: "analyst@mercatoiq.io",
        role: "admin",
      });

      const result = await service.loginWithGoogle({ id_token: "valid-token" });

      expect(usersService.findByEmail).toHaveBeenCalledWith("analyst@mercatoiq.io");
      expect(usersService.create).not.toHaveBeenCalled();
      expect(result).toEqual({
        access_token: "signed-jwt-token",
        user: {
          id: "user-123",
          email: "analyst@mercatoiq.io",
          role: "admin",
        },
      });
    });

    it("creates a new user with role 'user' when no account exists yet", async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          aud: "test-google-client-id.apps.googleusercontent.com",
          email: "new.scout@mercatoiq.io",
          email_verified: true,
        }),
      } as Response);

      usersService.findByEmail.mockResolvedValue(null);
      usersService.create.mockResolvedValue({
        _id: { toString: () => "user-456" },
        email: "new.scout@mercatoiq.io",
        role: "user",
      });

      const result = await service.loginWithGoogle({ id_token: "valid-new-token" });

      expect(usersService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          email: "new.scout@mercatoiq.io",
          role: "user",
          password_hash: expect.any(String),
        }),
      );
      expect(result).toEqual({
        access_token: "signed-jwt-token",
        user: {
          id: "user-456",
          email: "new.scout@mercatoiq.io",
          role: "user",
        },
      });
    });
  });
});

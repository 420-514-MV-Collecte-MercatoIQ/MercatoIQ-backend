import { UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtStrategy } from "./jwt.strategy";

describe("JwtStrategy", () => {
  const buildStrategy = (secret = "test-jwt-secret-key") => {
    const configService = {
      getOrThrow: jest.fn((key: string) => {
        if (key === "JWT_SECRET" && secret) {
          return secret;
        }
        throw new Error(`Missing config key: ${key}`);
      }),
    } as unknown as ConfigService;

    return {
      strategy: new JwtStrategy(configService),
      configService,
    };
  };

  it("reads JWT_SECRET via ConfigService.getOrThrow on construction", () => {
    const { configService } = buildStrategy("super-secret");
    expect(configService.getOrThrow).toHaveBeenCalledWith("JWT_SECRET");
  });

  it("throws during construction when JWT_SECRET is missing", () => {
    expect(() => buildStrategy("")).toThrow("Missing config key: JWT_SECRET");
  });

  it("returns AuthenticatedUser for valid user and admin payloads", () => {
    const { strategy } = buildStrategy();

    expect(
      strategy.validate({
        sub: "user-1",
        email: "scout@mercatoiq.io",
        role: "user",
      }),
    ).toEqual({
      userId: "user-1",
      email: "scout@mercatoiq.io",
      role: "user",
    });

    expect(
      strategy.validate({
        sub: "admin-1",
        email: "admin@mercatoiq.io",
        role: "admin",
      }),
    ).toEqual({
      userId: "admin-1",
      email: "admin@mercatoiq.io",
      role: "admin",
    });
  });

  it("throws UnauthorizedException when sub is missing", () => {
    const { strategy } = buildStrategy();

    expect(() =>
      strategy.validate({
        sub: "",
        email: "scout@mercatoiq.io",
        role: "user",
      }),
    ).toThrow(UnauthorizedException);
  });

  it("throws UnauthorizedException when role is not in USER_ROLES", () => {
    const { strategy } = buildStrategy();

    expect(() =>
      strategy.validate({
        sub: "user-1",
        email: "scout@mercatoiq.io",
        role: "superadmin" as any,
      }),
    ).toThrow(UnauthorizedException);
  });
});

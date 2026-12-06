import { Test, TestingModule } from "@nestjs/testing";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";

describe("AuthController", () => {
  let controller: AuthController;
  const authResponse = {
    access_token: "jwt-token",
    user: { id: "1", email: "a@b.dev", role: "user" },
  };
  const authService = {
    register: jest.fn().mockResolvedValue(authResponse),
    login: jest.fn().mockResolvedValue(authResponse),
    loginWithGoogle: jest.fn().mockResolvedValue(authResponse),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it("should be defined", () => {
    expect(controller).toBeDefined();
  });

  it("register delegates to AuthService.register", async () => {
    const dto = { email: "a@b.dev", password: "password123" };

    await expect(controller.register(dto)).resolves.toEqual(authResponse);
    expect(authService.register).toHaveBeenCalledWith(dto);
  });

  it("login delegates to AuthService.login", async () => {
    const dto = { email: "a@b.dev", password: "password123" };

    await expect(controller.login(dto)).resolves.toEqual(authResponse);
    expect(authService.login).toHaveBeenCalledWith(dto);
  });

  it("loginWithGoogle delegates to AuthService.loginWithGoogle", async () => {
    const dto = { id_token: "google-id-token" };

    await expect(controller.loginWithGoogle(dto)).resolves.toEqual(authResponse);
    expect(authService.loginWithGoogle).toHaveBeenCalledWith(dto);
  });
});

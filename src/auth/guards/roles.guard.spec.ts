import {
  Controller,
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { RolesGuard } from "./roles.guard";
import { Roles } from "../decorators/roles.decorator";

@Controller("players")
class PlayersTestController {
  list() {}

  @Roles("admin")
  purge() {}
}

@Controller("admin")
class AdminTestController {
  metrics() {}
}

function buildContext(
  controller: Function,
  handler: Function,
  user?: { userId: string; email: string; role: string },
): ExecutionContext {
  return {
    getClass: () => controller,
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

const admin = { userId: "1", email: "admin@test.dev", role: "admin" };
const user = { userId: "2", email: "user@test.dev", role: "user" };

describe("RolesGuard", () => {
  const guard = new RolesGuard(new Reflector());
  const players = PlayersTestController.prototype;
  const adminCtrl = AdminTestController.prototype;

  it("allows access when no @Roles() metadata is set", () => {
    const ctx = buildContext(PlayersTestController, players.list);
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it("allows an admin on an @Roles('admin') route", () => {
    const ctx = buildContext(PlayersTestController, players.purge, admin);
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it("rejects a user on an @Roles('admin') route with 403", () => {
    const ctx = buildContext(PlayersTestController, players.purge, user);
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it("rejects a request without req.user on an @Roles('admin') route with 401", () => {
    const ctx = buildContext(PlayersTestController, players.purge);
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it("requires the admin role on any /admin controller, even without @Roles()", () => {
    expect(guard.canActivate(buildContext(AdminTestController, adminCtrl.metrics, admin))).toBe(true);
    expect(() =>
      guard.canActivate(buildContext(AdminTestController, adminCtrl.metrics, user)),
    ).toThrow(ForbiddenException);
  });
});

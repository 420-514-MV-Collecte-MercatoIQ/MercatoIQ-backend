import { Body, Controller, HttpCode, HttpStatus, Post } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { AuthService } from "./auth.service";
import { ErrorResponseDto } from "../common/dto/paginated-response.dto";
import { AUTH_THROTTLE_OPTIONS } from "../config/security.config";
import { Public } from "./decorators/public.decorator";
import { AuthResponseDto } from "./dto/auth-response.dto";
import { GoogleAuthDto } from "./dto/google-auth.dto";
import { LoginDto } from "./dto/login.dto";
import { RegisterDto } from "./dto/register.dto";

@ApiTags("Auth")
@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Throttle(AUTH_THROTTLE_OPTIONS)
  @Post("register")
  @ApiOperation({
    summary: "Créer un nouveau compte utilisateur",
    description:
      "Enregistre un utilisateur avec le rôle par défaut `user`, hache le mot de passe via bcrypt et retourne un jeton JWT.",
  })
  @ApiBody({ type: RegisterDto })
  @ApiCreatedResponse({
    description: "Compte créé et jeton JWT émis",
    type: AuthResponseDto,
  })
  @ApiBadRequestResponse({
    description: "Données d’inscription invalides",
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: "Adresse courriel déjà utilisée",
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: "Trop de requêtes, veuillez réessayer plus tard",
    type: ErrorResponseDto,
  })
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Public()
  @Throttle(AUTH_THROTTLE_OPTIONS)
  @Post("login")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Authentifier un utilisateur existant",
    description:
      "Vérifie les identifiants (email / mot de passe) et retourne un jeton JWT Bearer pour accéder aux routes protégées.",
  })
  @ApiBody({ type: LoginDto })
  @ApiOkResponse({
    description: "Authentification réussie",
    type: AuthResponseDto,
  })
  @ApiBadRequestResponse({
    description: "Requête malformée",
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: "Identifiants invalides",
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: "Trop de requêtes, veuillez réessayer plus tard",
    type: ErrorResponseDto,
  })
  login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Public()
  @Throttle(AUTH_THROTTLE_OPTIONS)
  @Post("google")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Authentifier ou inscrire un utilisateur via Google OAuth",
    description:
      "Vérifie l'ID token Google, crée le compte s'il n'existe pas encore (rôle `user`) et retourne un jeton JWT Bearer.",
  })
  @ApiBody({ type: GoogleAuthDto })
  @ApiOkResponse({
    description: "Authentification Google réussie",
    type: AuthResponseDto,
  })
  @ApiBadRequestResponse({
    description: "Requête malformée",
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: "Jeton Google invalide ou non vérifié",
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: "Trop de requêtes, veuillez réessayer plus tard",
    type: ErrorResponseDto,
  })
  loginWithGoogle(@Body() dto: GoogleAuthDto) {
    return this.authService.loginWithGoogle(dto);
  }
}

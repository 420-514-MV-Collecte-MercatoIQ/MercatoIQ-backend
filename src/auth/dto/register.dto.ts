import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from "class-validator";

export class RegisterDto {
  @ApiProperty({
    example: "analyst@mercatoiq.io",
    description: "Adresse courriel unique de l’utilisateur",
    format: "email",
  })
  @IsEmail()
  email: string;

  @ApiProperty({
    example: "StrongPass2026!",
    description: "Mot de passe (entre 8 et 72 caractères)",
    minLength: 8,
    maxLength: 72,
  })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password: string;

  @ApiPropertyOptional({
    example: "Amine",
    description: "Prénom de l’utilisateur",
    maxLength: 80,
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  first_name?: string;

  @ApiPropertyOptional({
    example: "El Ghazi",
    description: "Nom de famille de l’utilisateur",
    maxLength: 80,
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  last_name?: string;

  @ApiPropertyOptional({
    example: "Olympique Lyonnais",
    description: "Club ou organisation (optionnel)",
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  organization?: string;
}

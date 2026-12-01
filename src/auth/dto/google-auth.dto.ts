import { ApiProperty } from "@nestjs/swagger";
import { IsNotEmpty, IsString } from "class-validator";

export class GoogleAuthDto {
  @ApiProperty({
    example: "eyJhbGciOiJSUzI1NiIsImtpZCI6Ij...",
    description: "Jeton d'identité Google (ID Token) issu de Google Identity Services",
  })
  @IsString()
  @IsNotEmpty()
  id_token: string;
}

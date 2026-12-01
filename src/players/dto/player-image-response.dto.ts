import { ApiProperty } from '@nestjs/swagger';

export class PlayerImageResponseDto {
  @ApiProperty({ example: 342229 })
  player_id: number;

  @ApiProperty({
    nullable: true,
    example:
      'https://upload.wikimedia.org/wikipedia/commons/5/57/Kylian_Mbapp%C3%A9_2018.jpg',
  })
  image_url: string | null;

  @ApiProperty({
    nullable: true,
    example:
      'https://upload.wikimedia.org/wikipedia/commons/thumb/5/57/Kylian_Mbapp%C3%A9_2018.jpg/320px-Kylian_Mbapp%C3%A9_2018.jpg',
  })
  thumbnail_url: string | null;

  @ApiProperty({
    nullable: true,
    example: 'https://en.wikipedia.org/wiki/Kylian_Mbapp%C3%A9',
  })
  wikipedia_url: string | null;
}

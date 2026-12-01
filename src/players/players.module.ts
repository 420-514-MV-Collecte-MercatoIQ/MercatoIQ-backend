import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { PlayerPortraitService } from './player-portrait.service';
import { PlayersController } from './players.controller';
import { PlayersService } from './players.service';

@Module({
  imports: [DatabaseModule],
  controllers: [PlayersController],
  providers: [PlayersService, PlayerPortraitService],
  exports: [PlayersService],
})
export class PlayersModule {}

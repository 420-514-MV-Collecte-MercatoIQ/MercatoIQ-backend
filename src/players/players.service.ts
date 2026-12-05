import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CACHE_PREFIXES, RedisCacheService } from '../cache';
import {
  SilverPlayer,
  SilverPlayerDocument,
} from '../database/schemas/silver';
import { PipelineService } from '../pipeline/pipeline.service';
import { CreatePlayerDto } from './dto/create-player.dto';
import { PlayerImageResponseDto } from './dto/player-image-response.dto';
import { PlayerQueryDto } from './dto/player-query.dto';
import { UpdatePlayerDto } from './dto/update-player.dto';
import {
  emptyPlayerPortrait,
  PlayerPortraitService,
} from './player-portrait.service';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class PlayersService {
  constructor(
    @InjectModel(SilverPlayer.name)
    private readonly playerModel: Model<SilverPlayerDocument>,
    private readonly cacheService: RedisCacheService,
    @Optional() private readonly portraitService?: PlayerPortraitService,
    @Optional() private readonly pipelineService?: PipelineService,
  ) {}

  // Get paginated players with optional filters (cached in Redis)
  async findAll(query: PlayerQueryDto) {
    const key = this.cacheService.buildKey(CACHE_PREFIXES.PLAYERS, query);

    return this.cacheService.getOrSet(key, async () => {
      const page = query.page || 1;
      const limit = query.limit || 20;
      const skip = (page - 1) * limit;

      const filter: any = {};

      if (query.name) {
        filter.player_name = {
          $regex: escapeRegex(query.name.trim()),
          $options: 'i',
        };
      }
      if (query.position) {
        filter.position = query.position;
      }
      if (query.nationality) {
        filter.nationality = query.nationality;
      }
      if (query.club_id) {
        filter['current_club.club_id'] = query.club_id;
      }
      if (query.competition_id) {
        filter.competition_id = query.competition_id;
      }
      if (query.season) {
        filter.season = query.season;
      }

      const data = await this.playerModel
        .find(filter)
        .sort({ current_market_value_eur: -1 })
        .skip(skip)
        .limit(limit)
        .exec();

      const total = await this.playerModel.countDocuments(filter).exec();

      return {
        data,
        meta: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      };
    });
  }

  // Get one player by player_id (cached in Redis)
  async findOne(playerId: number) {
    const key = `${CACHE_PREFIXES.PLAYERS}id:${playerId}`;

    return this.cacheService.getOrSet(key, async () => {
      const player = await this.playerModel
        .findOne({ player_id: playerId })
        .exec();

      if (!player) {
        throw new NotFoundException(`Player #${playerId} not found`);
      }

      return player;
    });
  }

  // Create a new player, purge caches, and trigger async incremental Gold refresh
  async create(dto: CreatePlayerDto) {
    try {
      const player = new this.playerModel({
        ...dto,
        ingested_at: new Date(),
      });
      const saved = await player.save();
      await this.cacheService.invalidateDomainCaches('players');
      this.pipelineService?.triggerCrudGoldRefresh();
      return saved;
    } catch (err: any) {
      if (err?.code === 11000) {
        throw new ConflictException(`Player #${dto.player_id} already exists`);
      }
      throw err;
    }
  }

  // Update a player by player_id, purge caches, and trigger async incremental Gold refresh
  async update(playerId: number, dto: UpdatePlayerDto) {
    const updated = await this.playerModel
      .findOneAndUpdate({ player_id: playerId }, dto, { new: true })
      .exec();

    if (!updated) {
      throw new NotFoundException(`Player #${playerId} not found`);
    }

    await this.cacheService.invalidateDomainCaches('players');
    this.pipelineService?.triggerCrudGoldRefresh();
    return updated;
  }

  // Delete a player by player_id, purge caches, and trigger async incremental Gold refresh
  async remove(playerId: number) {
    const deleted = await this.playerModel
      .findOneAndDelete({ player_id: playerId })
      .exec();

    if (!deleted) {
      throw new NotFoundException(`Player #${playerId} not found`);
    }

    await this.cacheService.invalidateDomainCaches('players');
    this.pipelineService?.triggerCrudGoldRefresh();
    return { deleted: true, player_id: playerId };
  }

  // Resolve and cache player portrait image via Wikipedia REST API v1
  async getPlayerImage(playerId: number): Promise<PlayerImageResponseDto> {
    const player = await this.findOne(playerId);
    if (!this.portraitService) {
      return emptyPlayerPortrait(playerId);
    }
    return this.portraitService.getPlayerPortrait(playerId, player.player_name);
  }
}

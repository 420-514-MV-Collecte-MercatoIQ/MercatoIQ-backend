import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { RedisCacheService } from '../cache';
import { SilverTransfer } from '../database/schemas/silver';
import { TransfersService } from './transfers.service';

describe('TransfersService', () => {
  let service: TransfersService;

  const mockTransfer = {
    _id: '65f000000000000000000001',
    player_id: 342229,
    season: 2024,
    competition_id: 'ES1',
    position: 'Attack',
  };

  const mockTransferModel: any = jest.fn().mockImplementation((dto) => ({
    ...dto,
    save: jest.fn().mockResolvedValue({ ...mockTransfer, ...dto }),
  }));

  mockTransferModel.find = jest.fn().mockReturnValue({
    sort: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue([mockTransfer]),
  });
  mockTransferModel.countDocuments = jest.fn().mockReturnValue({
    exec: jest.fn().mockResolvedValue(1),
  });
  mockTransferModel.findById = jest.fn().mockReturnValue({
    exec: jest.fn().mockResolvedValue(mockTransfer),
  });
  mockTransferModel.findByIdAndUpdate = jest.fn().mockReturnValue({
    exec: jest.fn().mockResolvedValue(mockTransfer),
  });
  mockTransferModel.findByIdAndDelete = jest.fn().mockReturnValue({
    exec: jest.fn().mockResolvedValue(mockTransfer),
  });

  const mockCacheService = {
    buildKey: jest.fn((prefix: string) => `${prefix}default`),
    getOrSet: jest.fn((_key: string, fetcher: () => Promise<any>) => fetcher()),
    invalidateDomainCaches: jest.fn().mockResolvedValue(1),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TransfersService,
        {
          provide: getModelToken(SilverTransfer.name),
          useValue: mockTransferModel,
        },
        {
          provide: RedisCacheService,
          useValue: mockCacheService,
        },
      ],
    }).compile();

    service = module.get<TransfersService>(TransfersService);
  });

  it('should return paginated transfers', async () => {
    const result = await service.findAll({
      page: 1,
      limit: 20,
      season: 2024,
      competition_id: 'ES1',
    });

    expect(mockTransferModel.find).toHaveBeenCalled();
    expect(result.data).toEqual([mockTransfer]);
    expect(result.meta.total).toBe(1);
  });

  it('should find a transfer by id', async () => {
    const transfer = await service.findOne('65f000000000000000000001');
    expect(transfer).toEqual(mockTransfer);
  });

  it('should throw NotFoundException for an invalid ObjectId', async () => {
    await expect(service.findOne('invalid-id')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('should throw NotFoundException if transfer is not found', async () => {
    mockTransferModel.findById.mockReturnValueOnce({
      exec: jest.fn().mockResolvedValue(null),
    });
    await expect(service.findOne('65f000000000000000000001')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('should create a transfer and invalidate transfers cache', async () => {
    const created = await service.create({
      player_id: 342229,
      season: 2024,
      competition_id: 'ES1',
    });
    expect(created.player_id).toBe(342229);
    expect(mockCacheService.invalidateDomainCaches).toHaveBeenCalledWith(
      'transfers',
    );
  });

  it('should update a transfer and invalidate transfers cache', async () => {
    const updated = await service.update('65f000000000000000000001', {
      transfer_fee_eur: 10000000,
    });
    expect(updated).toEqual(mockTransfer);
    expect(mockCacheService.invalidateDomainCaches).toHaveBeenCalledWith(
      'transfers',
    );
  });

  it('should delete a transfer and invalidate transfers cache', async () => {
    const res = await service.remove('65f000000000000000000001');
    expect(res).toEqual({
      deleted: true,
      id: '65f000000000000000000001',
    });
    expect(mockCacheService.invalidateDomainCaches).toHaveBeenCalledWith(
      'transfers',
    );
  });

  it('should not invalidate cache when update or remove throws NotFoundException', async () => {
    mockTransferModel.findByIdAndDelete.mockReturnValueOnce({
      exec: jest.fn().mockResolvedValue(null),
    });

    await expect(service.remove('65f000000000000000000001')).rejects.toThrow(
      NotFoundException,
    );
    expect(mockCacheService.invalidateDomainCaches).not.toHaveBeenCalled();
  });

  it('should return cached transfers without hitting DB on cache hit', async () => {
    const cached = { data: [mockTransfer], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } };
    mockCacheService.getOrSet.mockResolvedValueOnce(cached);

    const res = await service.findAll({ page: 1, limit: 20 });
    expect(res).toEqual(cached);
    expect(mockTransferModel.find).not.toHaveBeenCalled();
  });
});

import { Controller, Get, NotFoundException, Param, ParseIntPipe } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { SkipRequestTracking, TrackRequest } from '../tracking.js';

/** Class-level tracking: every handler is tracked unless it opts out. */
@Controller('customers')
@TrackRequest<{ id: number }[]>({ relations: { id: 'customers' } })
export class CustomersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  findAll() {
    return this.prisma.customer.findMany({ select: { id: true, name: true } });
  }

  /** Handler options override the class-level ones. */
  @Get(':id')
  @TrackRequest<{ id: number }>({ relations: { id: 'customers' }, fallback: { relation: 'customers', param: 'id' } })
  async findOne(@Param('id', ParseIntPipe) id: number) {
    const customer = await this.prisma.customer.findUnique({ where: { id } });
    if (!customer) throw new NotFoundException(`Customer ${id} not found`);
    return customer;
  }

  @Get('ping/health')
  @SkipRequestTracking()
  health() {
    return { ok: true };
  }
}

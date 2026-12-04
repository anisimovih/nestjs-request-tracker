import { Body, Controller, Get, Param, ParseIntPipe, Post } from '@nestjs/common';
import { TrackRequest } from '../tracking.js';
import type { CreateOrderDto, OrderResponse } from './orders.dto.js';
import { OrdersService } from './orders.service.js';

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  /**
   * Success: links the created order and its customer, read from the response body.
   * Failure (e.g. declined payment): no response IDs, so the customer is linked from the body instead.
   */
  @Post()
  @TrackRequest<OrderResponse>({
    relations: { id: 'orders', customer: { id: 'customers' } },
    fallback: { relation: 'customers', bodyKey: 'customerId' },
    metadata: { feature: 'checkout' },
  })
  create(@Body() dto: CreateOrderDto): Promise<OrderResponse> {
    return this.orders.create(dto);
  }

  /** A 404 still links to the requested order ID via the route param. */
  @Get(':id')
  @TrackRequest<OrderResponse>({
    relations: { id: 'orders' },
    fallback: { relation: 'orders', param: 'id' },
  })
  findOne(@Param('id', ParseIntPipe) id: number): Promise<OrderResponse> {
    return this.orders.findOne(id);
  }

  @Post(':id/cancel')
  @TrackRequest<OrderResponse>({
    relations: { id: 'orders', customer: { id: 'customers' } },
    fallback: { relation: 'orders', param: 'id' },
  })
  cancel(@Param('id', ParseIntPipe) id: number): Promise<OrderResponse> {
    return this.orders.cancel(id);
  }
}

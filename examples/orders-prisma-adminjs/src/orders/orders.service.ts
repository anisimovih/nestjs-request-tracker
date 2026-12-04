import { BadGatewayException, BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { isAxiosError } from 'axios';
import { PaymentsClient } from '../payments/payments.client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateOrderDto, OrderResponse } from './orders.dto.js';

@Injectable()
export class OrdersService {
  private readonly charges = new Map<number, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsClient,
  ) {}

  async create(dto: CreateOrderDto): Promise<OrderResponse> {
    if (!Number.isInteger(dto?.customerId) || !Number.isInteger(dto?.total) || dto.total <= 0) {
      throw new BadRequestException('customerId and a positive integer total are required');
    }
    const customer = await this.prisma.customer.findUnique({ where: { id: dto.customerId } });
    if (!customer) throw new NotFoundException(`Customer ${dto.customerId} not found`);

    const order = await this.prisma.order.create({ data: { customerId: customer.id, total: dto.total } });

    try {
      const charge = await this.payments.charge(order.total, `order-${order.id}`);
      this.charges.set(order.id, charge.chargeId);
      const paid = await this.prisma.order.update({ where: { id: order.id }, data: { status: 'paid' } });
      return this.toResponse(paid, customer, charge.chargeId);
    } catch (error) {
      await this.prisma.order.update({ where: { id: order.id }, data: { status: 'payment_failed' } });
      const detail = isAxiosError(error) ? (error.response?.data?.message ?? error.message) : String(error);
      throw new BadGatewayException(`Payment for order ${order.id} failed`, { cause: detail });
    }
  }

  async findOne(id: number): Promise<OrderResponse> {
    const order = await this.prisma.order.findUnique({ where: { id }, include: { customer: true } });
    if (!order) throw new NotFoundException(`Order ${id} not found`);
    return this.toResponse(order, order.customer, this.charges.get(id) ?? null);
  }

  async cancel(id: number): Promise<OrderResponse> {
    const order = await this.findOne(id);
    if (order.payment) await this.payments.refund(order.payment.chargeId);
    const cancelled = await this.prisma.order.update({
      where: { id },
      data: { status: 'cancelled' },
      include: { customer: true },
    });
    return this.toResponse(cancelled, cancelled.customer, order.payment?.chargeId ?? null);
  }

  private toResponse(
    order: { id: number; status: string; total: number },
    customer: { id: number; name: string },
    chargeId: string | null,
  ): OrderResponse {
    return {
      id: order.id,
      status: order.status,
      total: order.total,
      customer: { id: customer.id, name: customer.name },
      payment: chargeId ? { chargeId } : null,
    };
  }
}

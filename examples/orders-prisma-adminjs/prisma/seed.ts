import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

await prisma.customer.upsert({
  where: { email: 'ada@example.com' },
  update: {},
  create: { id: 1, name: 'Ada Lovelace', email: 'ada@example.com' },
});
await prisma.customer.upsert({
  where: { email: 'alan@example.com' },
  update: {},
  create: { id: 2, name: 'Alan Turing', email: 'alan@example.com' },
});

console.log('Seeded customers 1 and 2');
await prisma.$disconnect();

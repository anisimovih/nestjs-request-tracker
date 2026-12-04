import { AdminModule as AdminJsModule } from '@adminjs/nestjs';
import { Database, Resource } from '@adminjs/prisma';
import { Module } from '@nestjs/common';
import AdminJS, { ComponentLoader } from 'adminjs';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { requestTrackerResources } from './request-tracker.resources.js';

AdminJS.registerAdapter({ Database, Resource });

/**
 * AdminJS UI at /admin. No authentication, for demo purposes only:
 * use `AdminJsModule.createAdminAsync({ auth, sessionOptions })` in a real app.
 */
@Module({
  imports: [
    AdminJsModule.createAdminAsync({
      imports: [PrismaModule],
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) => {
        const componentLoader = new ComponentLoader();
        return {
          adminJsOptions: {
            rootPath: '/admin',
            componentLoader,
            branding: { companyName: 'nestjs-request-tracker example', withMadeWithLove: false },
            resources: requestTrackerResources(prisma, componentLoader, [
              { model: 'Order', relationField: 'orders' },
              { model: 'Customer', relationField: 'customers' },
            ]),
          },
        };
      },
    }),
  ],
})
export class AdminModule {}

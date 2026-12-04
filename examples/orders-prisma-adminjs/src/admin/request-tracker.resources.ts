import type { PrismaClient } from '@prisma/client';
import { getModelByName } from '@adminjs/prisma';
import type { ActionContext, ActionRequest, ActionResponse, ComponentLoader, ResourceWithOptions } from 'adminjs';
import path from 'node:path';

/**
 * AdminJS resources for nestjs-request-tracker models. Self-contained so it can be copied into any app:
 * read-only request lists, pretty JSON, links between incoming and outgoing calls, and a
 * "Requests" tab for each domain model linked through `@TrackRequest({ relations })`.
 */

// Component sources are bundled by AdminJS at runtime, so point at the source folder (works from src and dist).
const componentsDir = path.join(process.cwd(), 'src/admin/components');

const READ_ONLY = {
  new: { isAccessible: false },
  edit: { isAccessible: false },
  delete: { isAccessible: false },
  bulkDelete: { isAccessible: false },
};

const NAVIGATION = { name: 'Request tracking', icon: 'Activity' };

export interface TrackedModel {
  /** Prisma model name, e.g. `'Order'`. */
  model: string;
  /** Relation field on `IncomingRequest` linking to this model, e.g. `'orders'`. */
  relationField: string;
}

export function requestTrackerResources(
  prisma: PrismaClient,
  componentLoader: ComponentLoader,
  trackedModels: TrackedModel[],
): ResourceWithOptions[] {
  const JsonViewer = componentLoader.add('JsonViewer', path.join(componentsDir, 'json-viewer.jsx'));
  const RelatedRequests = componentLoader.add('RelatedRequests', path.join(componentsDir, 'related-requests.jsx'));

  const json = (...names: string[]) =>
    Object.fromEntries(
      names.map((name) => [
        name,
        { components: { show: JsonViewer }, isVisible: { list: false, filter: false, show: true, edit: false } },
      ]),
    );

  const incoming: ResourceWithOptions = {
    resource: { model: getModelByName('IncomingRequest'), client: prisma },
    options: {
      navigation: NAVIGATION,
      sort: { sortBy: 'id', direction: 'desc' },
      listProperties: ['id', 'method', 'url', 'statusCode', 'durationMs', 'userId', 'createdAt'],
      filterProperties: ['method', 'url', 'handler', 'statusCode', 'userId', 'createdAt'],
      properties: json('requestBody', 'query', 'params', 'responseBody', 'metadata'),
      actions: {
        ...READ_ONLY,
        outgoingCalls: {
          actionType: 'record',
          icon: 'ArrowRight',
          component: false,
          handler: async (_req: ActionRequest, _res: unknown, ctx: ActionContext): Promise<ActionResponse> => ({
            record: ctx.record!.toJSON(ctx.currentAdmin),
            redirectUrl: ctx.h.resourceUrl({
              resourceId: 'OutgoingRequest',
              search: `?filters.incomingRequest=${ctx.record!.id()}`,
            }),
          }),
        },
      },
    },
  };

  const outgoing: ResourceWithOptions = {
    resource: { model: getModelByName('OutgoingRequest'), client: prisma },
    options: {
      navigation: NAVIGATION,
      sort: { sortBy: 'id', direction: 'desc' },
      listProperties: ['id', 'target', 'method', 'url', 'statusCode', 'durationMs', 'incomingRequest', 'createdAt'],
      filterProperties: ['target', 'method', 'url', 'statusCode', 'incomingRequest', 'createdAt'],
      properties: json('requestBody', 'responseBody'),
      actions: READ_ONLY,
    },
  };

  const domain: ResourceWithOptions[] = trackedModels.map(({ model, relationField }) => ({
    resource: { model: getModelByName(model), client: prisma },
    options: {
      navigation: { name: 'Shop', icon: 'ShoppingCart' },
      actions: {
        requests: {
          actionType: 'record',
          icon: 'Activity',
          component: RelatedRequests,
          showInDrawer: false,
          handler: async (_req: ActionRequest, _res: unknown, ctx: ActionContext): Promise<ActionResponse> => {
            const id = Number(ctx.record!.id());
            const rows = await prisma.incomingRequest.findMany({
              where: { [relationField]: { some: { id } } },
              orderBy: { id: 'desc' },
              take: 100,
              select: {
                id: true,
                method: true,
                url: true,
                statusCode: true,
                durationMs: true,
                createdAt: true,
                _count: { select: { outgoingRequests: true } },
              },
            });
            return {
              record: ctx.record!.toJSON(ctx.currentAdmin),
              requests: rows.map(({ _count, ...row }) => ({ ...row, outgoingCount: _count.outgoingRequests })),
            };
          },
        },
      },
    },
  }));

  return [incoming, outgoing, ...domain];
}

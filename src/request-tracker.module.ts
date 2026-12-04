import {
  DynamicModule,
  InjectionToken,
  Module,
  ModuleMetadata,
  OptionalFactoryDependency,
  Provider,
} from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { REQUEST_TRACKER_OPTIONS } from './constants.js';
import { RequestTrackerInterceptor } from './request-tracker.interceptor.js';
import { RequestTracker } from './request-tracker.service.js';
import type { RequestTrackerOptions } from './types.js';

export interface RequestTrackerAsyncOptions<R extends string = string> {
  imports?: ModuleMetadata['imports'];
  inject?: (InjectionToken | OptionalFactoryDependency)[];
  useFactory: (...args: any[]) => RequestTrackerOptions<R> | Promise<RequestTrackerOptions<R>>;
}

/**
 * Registers the tracker globally. Import once in the root module.
 *
 * Routes are tracked when decorated with `@TrackRequest()` (or always, with `trackAllRoutes`).
 * Outgoing calls are tracked for HTTP clients passed to `RequestTracker.trackAxios()`.
 */
@Module({})
export class RequestTrackerModule {
  static forRoot<R extends string = string>(options: RequestTrackerOptions<R>): DynamicModule {
    return RequestTrackerModule.build([{ provide: REQUEST_TRACKER_OPTIONS, useValue: options }]);
  }

  static forRootAsync<R extends string = string>(options: RequestTrackerAsyncOptions<R>): DynamicModule {
    return RequestTrackerModule.build(
      [{ provide: REQUEST_TRACKER_OPTIONS, useFactory: options.useFactory, inject: options.inject ?? [] }],
      options.imports,
    );
  }

  private static build(optionProviders: Provider[], imports: ModuleMetadata['imports'] = []): DynamicModule {
    return {
      module: RequestTrackerModule,
      global: true,
      imports,
      providers: [
        ...optionProviders,
        RequestTracker,
        RequestTrackerInterceptor,
        { provide: APP_INTERCEPTOR, useExisting: RequestTrackerInterceptor },
      ],
      exports: [RequestTracker, RequestTrackerInterceptor, REQUEST_TRACKER_OPTIONS],
    };
  }
}

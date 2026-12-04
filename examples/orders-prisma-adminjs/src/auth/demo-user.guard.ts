import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';

/**
 * Stand-in for real authentication: `x-user-id: 42` becomes `req.user = { id: 42 }`.
 * The tracker's default `getUserId` reads `req.user.id`, so every record gets the acting user.
 */
@Injectable()
export class DemoUserGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const id = Number(req.headers['x-user-id']);
    if (Number.isInteger(id)) req.user = { id };
    return true;
  }
}

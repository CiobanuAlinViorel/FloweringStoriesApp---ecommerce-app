// Route-param validation (audit SEC-06): a dynamic `[id]` segment must be an ObjectId
// before it reaches a query, so malformed ids get a clean 400 instead of a cast error.
import { objectIdSchema } from '@/lib/validators/objectIdSchema';
import { HttpError } from '@/lib/server/http';

export function parseObjectId(value: unknown): string {
  const parsed = objectIdSchema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, 'Invalid identifier');
  return parsed.data;
}

/** `const id = await idParam(params);` in an `[id]` route handler. */
export async function idParam(params: Promise<{ id: string }>): Promise<string> {
  const { id } = await params;
  return parseObjectId(id);
}

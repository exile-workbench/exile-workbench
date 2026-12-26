// The Hub's hashed assets (S14 R5): one exact GET route per listed file, no token, its listed content type and the immutable headers.
import { ApiErrorSchema } from '@exile-workbench/contracts';
import type { FastifyInstance } from 'fastify';
import { GUARD_REPLIES } from '../../http/guards.ts';
import type { HubBuild } from '../../start/hub-build.ts';
import { ASSET_HEADERS } from './headers.ts';

export const registerAssets = (app: FastifyInstance, build: HubBuild): void => {
  for (const [path, asset] of build.assets) {
    app.get(
      path,
      { schema: { response: { ...GUARD_REPLIES, 500: ApiErrorSchema } } },
      async (_request, reply) => reply.headers(ASSET_HEADERS).type(asset.type).send(asset.bytes),
    );
  }
};

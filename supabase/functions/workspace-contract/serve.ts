import { serveLogged } from '../_shared/logging/context.ts';

import { handleWorkspaceContract } from './handler.ts';

serveLogged(Deno, 'workspace-contract', handleWorkspaceContract);

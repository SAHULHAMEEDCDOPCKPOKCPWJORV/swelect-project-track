// The public half of the template key (not a secret). Used once, to encrypt the templates for this app.
import { handler, ok } from '@/server/auth';
import { publicKey } from '@/server/projectTypes';

export const GET = handler(async () => ok({ publicKey: await publicKey() }));

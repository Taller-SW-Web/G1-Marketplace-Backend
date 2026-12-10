import { reconcileC001EmailDelivery } from '../src/notifications/c001-email.service';
import { createBrevoAcceptanceLookup } from '../src/notifications/commercial-mail-transport';
import { PrismaService } from '../src/prisma/prisma.service';
import { validateTestDatabase } from './test-database';

async function main(env: NodeJS.ProcessEnv, args: string[]) {
  if (env.NODE_ENV !== 'test' || env.H3_ALLOW_TEST_DATABASE_WRITES !== 'true') {
    return 'qa_only';
  }
  if (args.length !== 1) return 'invalid_delivery';
  let url: string;
  try {
    url = validateTestDatabase(env);
    if (!['', '?schema=public'].includes(new URL(url).search)) return 'invalid_test_database';
  } catch {
    return 'invalid_test_database';
  }
  const lookup = createBrevoAcceptanceLookup(env);
  const prisma = new PrismaService({ datasourceUrl: url });
  try {
    return await reconcileC001EmailDelivery(prisma.notificationDelivery, args[0], lookup);
  } finally {
    await prisma.$disconnect();
  }
}

void main(process.env, process.argv.slice(2)).then((status) => {
  console.log(JSON.stringify({ status }));
  if (status !== 'reconciled') process.exitCode = 1;
}).catch(() => {
  console.error('C001_RECONCILE_FAILED');
  process.exitCode = 1;
});

import { randomUUID } from 'node:crypto';
import { createDb } from './db.js';
import { migrate } from './migrate.js';
import { createOperator, findOperatorByUsername } from './repos/people.js';

const user = process.env.ADMIN_USER;
const pass = process.env.ADMIN_PASS;
if (!user || !pass) throw new Error('ADMIN_USER y ADMIN_PASS son obligatorios');

const sql = createDb(process.env.DATABASE_URL ?? 'postgres://remiseria:remiseria@localhost:5432/remiseria');
await migrate(sql);
if (await findOperatorByUsername(sql, user)) console.log(`El admin "${user}" ya existe`);
else {
  await createOperator(sql, { id: randomUUID(), username: user, password: pass, role: 'admin' });
  console.log(`Admin "${user}" creado`);
}
await sql.end();

import postgres from 'postgres';

export type Sql = postgres.Sql;
// Si la conexión muere en medio de una transacción, la base no se entera y dejaría ese pedido bloqueado para siempre.
export const createDb = (url: string): Sql => postgres(url, { onnotice: () => {}, connection: { idle_in_transaction_session_timeout: 5000 } });

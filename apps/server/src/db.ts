import postgres from 'postgres';

export type Sql = postgres.Sql;
export const createDb = (url: string): Sql => postgres(url, { onnotice: () => {} });

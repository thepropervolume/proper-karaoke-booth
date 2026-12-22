import type { Pool, RowDataPacket } from 'mysql2/promise';

/** Optional additive schema. A missing table keeps existing email sign-ins available. */
export async function checkAccountUsernames(pool: Pool): Promise<boolean> {
  await pool.execute('SELECT account_id,username FROM booth_account_usernames LIMIT 0');
  const [columns] = await pool.execute<(RowDataPacket & {
    name: string; dataType: string; columnType: string; characterLength: number | string | null;
    characterSet: string | null; collation: string | null; nullable: string; extra: string;
  })[]>(`
    SELECT COLUMN_NAME AS name,DATA_TYPE AS dataType,COLUMN_TYPE AS columnType,
      CHARACTER_MAXIMUM_LENGTH AS characterLength,CHARACTER_SET_NAME AS characterSet,
      COLLATION_NAME AS collation,IS_NULLABLE AS nullable,EXTRA AS extra
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='booth_account_usernames'
    AND COLUMN_NAME IN ('account_id','username')`);
  // Compare against the exact canonical handle schema, including its binary
  // collation and the unsigned account identifier used by booth_accounts.id.
  const account = columns.find(column => column.name === 'account_id');
  const username = columns.find(column => column.name === 'username');
  if (columns.length !== 2 || !account || account.dataType !== 'int' ||
      !/^int(?:\(\d+\))? unsigned$/.test(account.columnType) || account.nullable !== 'NO' ||
      account.extra !== '' || !username || username.dataType !== 'varchar' ||
      username.columnType !== 'varchar(30)' || Number(username.characterLength) !== 30 ||
      username.characterSet !== 'ascii' || username.collation !== 'ascii_bin' ||
      username.nullable !== 'NO' || username.extra !== '') return false;
  const [indices] = await pool.execute<(RowDataPacket & { indexName: string; columnName: string })[]>(`
    SELECT INDEX_NAME AS indexName,MAX(COLUMN_NAME) AS columnName FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='booth_account_usernames' AND NON_UNIQUE=0
    GROUP BY INDEX_NAME HAVING COUNT(*)=1 AND MAX(SUB_PART) IS NULL`);
  const [cascade] = await pool.execute<RowDataPacket[]>(`
    SELECT k.CONSTRAINT_NAME FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE k
    INNER JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA
    AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME
    WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME='booth_account_usernames' AND k.COLUMN_NAME='account_id'
    AND k.REFERENCED_TABLE_SCHEMA=DATABASE() AND k.REFERENCED_TABLE_NAME='booth_accounts'
    AND k.REFERENCED_COLUMN_NAME='id' AND r.DELETE_RULE='CASCADE'`);
  return indices.some(row => row.indexName === 'PRIMARY' && row.columnName === 'account_id') &&
    indices.some(row => row.columnName === 'username') && cascade.length === 1;
}

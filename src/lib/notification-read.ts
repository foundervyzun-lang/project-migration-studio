export function applyReadThrough<T extends { created_at: string; is_read: boolean }>(rows: T[], through?: string): T[] {
  return through ? rows.map(row => Date.parse(row.created_at) <= Date.parse(through) ? { ...row, is_read: true } : row) : rows;
}
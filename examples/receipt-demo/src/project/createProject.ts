import { HttpError, type Db } from '../db/client';

export interface CreateProjectInput {
  name: string;
  expiresAt: string; // ISO date
}

export async function createProject(db: Db, input: CreateProjectInput) {
  if (!input.name.trim()) throw new HttpError(400, 'name is required');
  if (Number.isNaN(Date.parse(input.expiresAt))) throw new HttpError(400, 'expiresAt must be a date');

  return db.tx(async (tx) => {
    const [project] = await tx.query<{ id: number }>(
      'INSERT INTO project (name, expires_at) VALUES ($1, $2) RETURNING id',
      [input.name, input.expiresAt],
    );
    await tx.query('INSERT INTO receipt_book (project_id) VALUES ($1)', [project!.id]);
    return project;
  });
}

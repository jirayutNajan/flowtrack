import { HttpError, type Db } from '../db/client';

export interface IssueReceiptInput {
  projectId: number;
  payerName: string;
  amount: number;
}

export async function issueReceipt(db: Db, input: IssueReceiptInput) {
  const [project] = await db.query<{ id: number; expires_at: string }>(
    'SELECT id, expires_at FROM project WHERE id = $1',
    [input.projectId],
  );
  if (!project) throw new HttpError(404, 'project not found');

  if (new Date(project.expires_at) < new Date()) {
    throw new HttpError(409, 'project has expired');
  }

  return db.tx(async (tx) => {
    const [book] = await tx.query<{ id: number; next_number: number }>(
      'SELECT id, next_number FROM receipt_book WHERE project_id = $1 FOR UPDATE',
      [project.id],
    );
    await tx.query(
      'INSERT INTO receipt (receipt_book_id, number, payer_name, amount) VALUES ($1, $2, $3, $4)',
      [book!.id, book!.next_number, input.payerName, input.amount],
    );
    await tx.query('UPDATE receipt_book SET next_number = next_number + 1 WHERE id = $1', [book!.id]);
    return { number: book!.next_number };
  });
}

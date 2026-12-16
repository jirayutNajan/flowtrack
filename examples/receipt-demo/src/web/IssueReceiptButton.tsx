// Frontend: the "Issue receipt" button on the project page.
export function IssueReceiptButton({ projectId }: { projectId: number }) {
  async function onClick() {
    const payerName = prompt('Payer name?');
    if (!payerName) return;
    const res = await fetch(`/api/projects/${projectId}/receipts`, {
      method: 'POST',
      body: JSON.stringify({ payerName, amount: 100 }),
    });
    if (!res.ok) alert(await res.text());
  }
  return <button onClick={onClick}>Issue receipt</button>;
}

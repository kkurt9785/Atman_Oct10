export function AttendanceReview({ reasons }: { reasons?: string[] }) {
  if (!reasons?.length) return null;
  return <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
    <p className="font-extrabold">확인 필요</p>
    <ul>{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
  </div>;
}

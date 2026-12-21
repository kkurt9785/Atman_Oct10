import { payoutDateKST, type PayoutStatement } from './gig-pay';

export type ArchiveSite = {
  staffId: string; facilityId: string | null; name: string; active: boolean;
  snapshot: { acceptedAt?: string | null; startTime?: string | null; endTime?: string | null;
    breakMinutes?: number | null; payRate?: number | null; payBasis?: string | null;
    contractStart?: string | null; contractEnd?: string | null } | null;
};
export type ArchiveEntry = {
  id: string; staffId: string; statement: PayoutStatement; confirmation: 'received' | 'missing' | null;
};

export function archiveDate(s: PayoutStatement) {
  return s.status === 'paid' ? payoutDateKST(s.paidAt, s.payAt) : s.payAt ?? '';
}

export function archiveLabel(item: ArchiveEntry) {
  if (item.statement.status === 'scheduled') return '지급 예정';
  if (item.statement.status !== 'paid') return '지급 취소';
  return item.confirmation === 'received' ? '입금 확인' : item.confirmation === 'missing' ? '미입금 표시' : '입금 확인 전';
}

// Only the owner's links are passed in. Identical business names must never join two accounts.
export function buildGigArchive(sites: ArchiveSite[], entries: ArchiveEntry[]) {
  const owners = new Map(sites.map(site => [site.staffId, site]));
  const byId = new Map<string, ArchiveEntry>();
  for (const row of entries) {
    if (owners.has(row.staffId) && ['paid', 'scheduled'].includes(row.statement.status)) byId.set(row.id, row);
  }
  const rows = Array.from(byId.values()).sort((a, b) =>
    archiveDate(b.statement).localeCompare(archiveDate(a.statement)) || a.id.localeCompare(b.id));
  const paid = new Map<string, number>();
  for (const row of rows) {
    if (row.statement.status === 'paid') paid.set(row.staffId, (paid.get(row.staffId) ?? 0) + 1);
  }
  const regulars = sites.map(site => ({ ...site, count: paid.get(site.staffId) ?? 0 }))
    .filter(site => site.active && site.facilityId && site.count >= 2)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ko'));
  return { rows, regulars, owners };
}

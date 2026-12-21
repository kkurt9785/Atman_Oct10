import Link from 'next/link';

export function ManageBackLink({ href, label }: { href: string; label: string }) {
  return <Link href={href} className="mt-1 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-label font-bold text-sub active:text-primary" aria-label={`${label} 화면으로 돌아가기`}>
    <span aria-hidden="true" className="text-[1.0625rem]">←</span><span>{label}</span>
  </Link>;
}

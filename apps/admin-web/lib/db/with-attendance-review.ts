// ATT-C가 아직 적용되지 않은 사업장에서는 기존 목록으로 한 번만 재조회한다.
// 다른 실패는 기존 오류 처리에 맡긴다. 월 목록은 readAllRows가 원래 오류를 cause에 보관한다.
function missingReviewColumn(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const { code, message } = error as { code?: string; message?: string };
  return (code === '42703' || code === 'PGRST204') && message?.includes('review_reasons');
}

export async function withAttendanceReview<T extends { error: unknown }>(read: (suffix: '' | ',review_reasons') => PromiseLike<T>): Promise<T> {
  try {
    const result = await read(',review_reasons');
    if (!missingReviewColumn(result.error)) return result;
  } catch (error) {
    if (!(error instanceof Error) || !missingReviewColumn(error.cause)) throw error;
  }
  return read('');
}

// Keep an explicit workplace choice across tabs within this browser session.
export function selectedGigStaff(userId: string) {
  try { return window.sessionStorage.getItem(`gig-selected-staff:${userId}`); }
  catch { return null; }
}

export function rememberGigStaff(userId: string, staffId: string) {
  if (!userId || !staffId) return;
  try { window.sessionStorage.setItem(`gig-selected-staff:${userId}`, staffId); }
  catch { /* Storage can be unavailable in an embedded browser. */ }
}

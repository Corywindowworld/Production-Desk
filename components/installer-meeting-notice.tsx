'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';

export function InstallerMeetingNotice() {
  const pathname = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const endpoint = '/api/installer/meeting-notice';

  useEffect(() => {
    const modal = dialog.current;
    if (!modal || Date.now() >= Date.parse('2026-12-11T12:00:00-05:00')) return;
    const controller = new AbortController();
    async function check() {
      try {
        const response = await fetch(endpoint, { cache: 'no-store', signal: controller.signal });
        if (response.ok && (await response.json()).pending && !controller.signal.aborted) modal?.showModal();
      } catch {
        // Navigation cancels this check. A new page checks the account again.
      }
    }
    void check();
    return () => { controller.abort(); modal.close(); };
  }, [pathname]);

  async function confirm() {
    setSaving(true);
    setError('');
    try {
      const response = await fetch(endpoint, { method: 'POST' });
      if (!response.ok) throw new Error();
      dialog.current?.close();
    } catch {
      setError('Could not save your confirmation. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return <dialog ref={dialog} className="installer-meeting-notice" aria-label="End-of-year installer meeting"
    onCancel={event => event.preventDefault()}>
    <div>
      <img src="/installer-meeting-dec-11.webp" alt="Window World Tampa Bay end-of-year installer meeting, Friday, December 11, 2026, 10 AM to noon. Lunch will be provided. Thank you for the hard work and care you put into every installation this year. Happy holidays to you and your families!" />
      {error && <p role="alert">{error}</p>}
      <button type="button" disabled={saving} onClick={confirm}>{saving ? 'Saving?' : 'Confirm'}</button>
    </div>
  </dialog>;
}

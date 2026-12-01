"use client";
import {useEffect, useRef, useState} from 'react';
import {openInAppDocument} from '@/lib/in-app-print';

export function InventoryWorkspace() {
  const frame = useRef<HTMLIFrameElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const receive = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow ||
          event.data?.type !== 'inventory-print-receipt' || !/^\d+$/.test(String(event.data.receiptNumber))) return;
      const number = String(event.data.receiptNumber);
      const url = '/api/inventory/receipt?number=' + encodeURIComponent(number);
      setError('');
      try {
        const response = await fetch(url, {cache:'no-store'});
        if (!response.ok) throw Error('Could not load receipt. Please try again.');
        const html = await response.text();
        if (!active) return;
        openInAppDocument({
          html, title:'Material Receipt ' + number, waitForImages:true,
          pdf: async () => {
            const result = await fetch(url + '&format=pdf', {cache:'no-store'});
            if (!result.ok) throw Error('Could not download receipt.');
            return result.blob();
          },
        });
      } catch (error) {
        if (active) setError((error as Error).message);
      }
    };
    window.addEventListener('message', receive);
    return () => { active = false; window.removeEventListener('message', receive); };
  }, []);
  return <>{error && <p role="alert">{error}</p>}<iframe ref={frame} title="Tampa Inventory Beta" src="/inventory/workspace"
    style={{display:'block',width:'100%',height:'calc(100dvh - 9rem)',minHeight:480,border:0}} /></>;
}

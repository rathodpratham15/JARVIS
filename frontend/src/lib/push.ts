import { api } from './api';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** Register the app service worker (needed for installability and push). */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js');
  } catch {
    return null;
  }
}

/** Subscribe this browser to web push and register the real subscription with the backend. */
export async function subscribeToPush(): Promise<boolean> {
  if (!pushSupported()) return false;
  if (Notification.permission === 'default') {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return false;
  }
  if (Notification.permission !== 'granted') return false;

  // The server may have no VAPID keys configured (503). Remember that for this tab session
  // so we do not hit the endpoint on every page load.
  if (sessionStorage.getItem('jarvis_push_unavailable') === '1') return false;
  let public_key = '';
  try {
    ({ public_key } = await api.getVapidPublicKey());
  } catch {
    sessionStorage.setItem('jarvis_push_unavailable', '1');
    return false;
  }
  if (!public_key) {
    sessionStorage.setItem('jarvis_push_unavailable', '1');
    return false;
  }

  await registerServiceWorker();
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(public_key),
    });
  }
  await api.registerPush({ token: sub.endpoint, platform: 'webpush', subscription: sub });
  return true;
}

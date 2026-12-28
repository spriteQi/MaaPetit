import { isTauri } from './paths';

export function isLocalManagementClient(): boolean {
  if (isTauri()) return true;
  if (typeof window === 'undefined' || !window.location?.hostname) return true;
  const host = window.location.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

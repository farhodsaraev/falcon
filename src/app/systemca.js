// Adapted from Nod desktop/main/system-certificates.mjs (Apache-2.0); changed: imports node:tls as a whole
// module, guards for Node older than 24.5 (no tls.getCACertificates/setDefaultCACertificates), runs on import.
//
// Trust the certificates Windows trusts, as well as Node's own list. Antivirus HTTPS scanning and company
// proxies put their own certificate in the Windows store; without this, calls to OpenRouter, the update
// check and the voice service fail with "self-signed certificate in chain". Certificate checks stay on.
// Imported first by launch.js, preview.mjs and watchdog.mjs, so it applies before any connection is made.
import { X509Certificate } from 'node:crypto';
import tls from 'node:tls';

/** Adds the system's unexpired certificates to the default list. Returns true when it changed the list. */
export function trustSystemCertificates(api = tls) {
  if (typeof api?.getCACertificates !== 'function' || typeof api?.setDefaultCACertificates !== 'function') return false;
  try {
    const now = Date.now();
    const system = api.getCACertificates('system').filter((cert) => {
      try {
        return new X509Certificate(cert).validToDate.getTime() > now;
      } catch {
        return true;
      }
    });
    if (!system.length) return false;
    api.setDefaultCACertificates([...new Set([...api.getCACertificates('default'), ...system])]);
    return true;
  } catch {
    return false;   // Node's own list still works
  }
}

trustSystemCertificates();

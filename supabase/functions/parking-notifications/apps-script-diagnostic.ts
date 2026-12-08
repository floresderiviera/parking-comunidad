// A read-only-in-business-terms health probe: this endpoint NEVER sends email.
// The Apps Script receiver rejects the intentionally invalid recipient BEFORE
// reading any delivery toggles, reserving an outbox ID, or calling MailApp.
// The only remote side effect is consuming a one-time nonce in CacheService.
import { makeSignedMailAppRequest } from './apps-script-mail.ts';

export type MailAppDiagnostic = {
  ok: true;
  endpointReachable: true;
  signatureVerified: true;
  invalidRecipientRejected: true;
  mailSent: false;
};

const INVALID_RECIPIENT = 'not-an-email'; // deliberately invalid for all allowlists

function requireAppsScriptEndpoint(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'https:' ||
      url.hostname !== 'script.google.com' ||
      !/^\/macros\/s\/[^/]+\/exec$/.test(url.pathname) ||
      url.search !== '' || url.hash !== '' ||
      url.username !== '' || url.password !== '')
    throw new Error('Configured Apps Script Web App URL is invalid');
  return url.toString();
}

export async function diagnoseMailAppConnection(
  config: { url: string; secret: string },
  fetchImpl: typeof fetch = fetch
): Promise<MailAppDiagnostic> {
  if (!config.secret || config.secret.length < 32)
    throw new Error('MailApp bridge signing key not configured');
  const endpoint = requireAppsScriptEndpoint(config.url);
  // No valid email can be delivered, regardless of what an administrator
  // has set in the live MailApp flags or recipient allowlist.
  const signed = await makeSignedMailAppRequest({
    outboxId: crypto.randomUUID(),
    recipient: INVALID_RECIPIENT,
    event: {
      eventType: 'incident.created',
      reference: 'MAIL-HEALTH-CHECK',
      type: 'Prueba sin envío',
      status: 'Simulación',
    },
    attachments: [],
  }, config.secret);
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(signed),
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => null);
  // Apps Script ContentService often responds HTTP 200 even for app-level 400.
  // This specific error happens AFTER HMAC validation, before MailApp.
  if (!response.ok || result?.status !== 400 ||
      result?.ok !== false || result?.error !== 'Invalid recipient' ||
      result?.accepted === true)
    throw new Error('MailApp diagnostic rejected or unexpected; no delivery attempted by diagnostic');
  return {
    ok: true,
    endpointReachable: true,
    signatureVerified: true,
    invalidRecipientRejected: true,
    mailSent: false,
  };
}

// Resend FIRST. MailApp is a strictly conditional emergency provider,
// NEVER an additional send or a retry after ambiguous Resend acceptance.
import {sendViaResend,ResendDefinitelyRejectedError} from './resend-mail.ts';
export {ResendDefinitelyRejectedError} from './resend-mail.ts';
import {sendViaAppsScript} from './apps-script-mail.ts';
import type {ResendMail,ResendConfig} from './resend-mail.ts';

export type MailAppBackupConfig={url:string;secret:string};
export type TransportDependencies={
  resend:typeof sendViaResend;
  mailapp:typeof sendViaAppsScript;
};
export async function sendWithPrimaryFailover(
  mail:ResendMail,
  settings:{resend:ResendConfig;mailapp:MailAppBackupConfig},
  deps:TransportDependencies={resend:sendViaResend,mailapp:sendViaAppsScript}
):Promise<string>{
  try{
    return await deps.resend(mail,settings.resend);
  }catch(err){
    if(!(err instanceof ResendDefinitelyRejectedError))throw err;
    if(mail.cc?.length||mail.template)
      throw new Error('MailApp bridge lacks CC/template parity; manual reconciliation required');
    // A real, explicit negative response (401/403/429 + provider JSON)
    // is required. NEVER fail over on timeout, network error, 5xx,
    // a malformed response, 409 or success with missing message ID.
    // The identical outbox ID, recipient, event and PDF/XLSX are reused.
    return await deps.mailapp(mail,settings.mailapp);
  }
}

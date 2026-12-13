import { prepareResendEmail } from '@dustwave/worker-core/email';
import { escapeHtml } from './film-embed.js';
import { mailbox } from './mailbox.js';
export { mailbox };

export function streamSender(env) {
  if (!env.STREAM_RECOVERY_FROM || !env.RESEND_API_KEY) return;
  const sender = env.STREAM_RECOVERY_FROM.trim();
  const address = mailbox(sender.match(/^[^<>\r\n]*<([^<>\r\n]+)>$/u)?.[1] ?? sender);
  if (!address) throw new Error('STREAM_RECOVERY_FROM must contain one verified sender address.');
  return `Stream <${address}>`;
}

export function workspaceEmail(link, signup) {
  return streamLinkEmail(signup ? {
    subject: 'Confirm your email for Stream', heading: 'Confirm your email',
    message: 'Confirming your email creates your filmmaker account and signs you in.',
    action: 'Create my account', link
  } : {
    subject: 'Sign in to Stream', message: 'Use this link to go straight to your dashboard.',
    action: 'Open my dashboard', link
  });
}

export function viewerRecoveryEmail(link, title) {
  return streamLinkEmail({
    subject: 'Your Stream access link', heading: 'Your viewing link',
    message: 'Use this private link to get back to “' + title + '”.',
    action: 'Continue watching', link
  });
}

export function screeningEmail(link, invitation) {
  return streamLinkEmail({
    subject: 'Your private screening on Stream', heading: 'Your private screening',
    message: invitation ? 'You’re invited to watch “' + invitation.title + '”.'
      : 'Open this link in the browser where you requested it. Pressing Play shares your viewing progress with the filmmaker.',
    action: 'Open screening', link, deadline: invitation?.deadline, password: invitation?.password
  });
}

// Small, decorative play mark. The wordmark is live text even in clients without CSS.
const mark = [
  [5], [12, 8, 5, '#fff33d'], [19, 12, 11, '#009bff'], [24, 4, 6, '#fa447f'],
  [31, 8, 17, '#c9f43b'], [26, 4, 8, '#009bff'], [18, 6, 18, '#fff33d'],
  [12, 12, 5, '#fa447f'], [5]
].map(([width, gap, tail, color]) => {
  const bar = (length, ink, left = 0) =>
    `<span style="display:inline-block;vertical-align:top;width:${length}px;height:4px;margin-left:${left}px;background-color:${ink}"></span>`;
  return `<div style="height:4px;font-size:0;line-height:0">${bar(width, '#ffffff')}${tail ? bar(tail, color, gap) : ''}</div>`;
}).join('');

// One direct link in either format. No remote assets or scripts.
export function streamLinkEmail({ subject, heading = subject, message, action, link, deadline, password }) {
  const expiry = deadline
    ? 'Watch by ' + new Date(deadline).toLocaleString('en-US', {
        month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC'
      }) + ' UTC.'
    : 'This private link works once and expires in 15 minutes.';
  const footer = deadline
    ? 'Keep this email private. The filmmaker sees viewing progress under your email address, even if you forward the link.'
    : 'You can ignore this email if you didn\'t ask for a link.';
  const text = [subject, message, expiry, password && 'Password: ' + password, action + '\n' + link, footer].filter(Boolean).join('\n\n');
  const title = escapeHtml(subject);
  const html = `<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${title}</title>
<style>
@media (prefers-color-scheme: dark) {
  .page { background-color: #101010 !important; }
  .letter { background-color: #202020 !important; color: #f8f8f8 !important; border-color: #444444 !important; }
  .note { color: #cecece !important; border-color: #636363 !important; }
  .action { color: #151515 !important; background-color: #fafafa !important; border-color: #fafafa !important; }
}
</style>
</head>
<body class="page" style="margin:0;background-color:#f3f3f3">
<div class="page" lang="en" dir="ltr" style="padding:24px 12px;background-color:#f3f3f3">
<!--[if mso]><table role="presentation" align="center" width="560"><tr><td><![endif]-->
<table class="letter" role="presentation" align="center" width="100%" cellspacing="0" cellpadding="0" style="margin:auto;max-width:560px;border:1px solid #dedede;border-radius:12px;border-spacing:0;background-color:#fff;color:#151515;font-family:Arial,Helvetica,sans-serif">
  <tr>
    <td bgcolor="#151515" style="padding:20px 0 20px 24px;border-radius:11px 0 0 0;color:#fff;font:900 32px/36px 'Arial Black',Arial,Helvetica,sans-serif;letter-spacing:-2px">Stream</td>
    <td bgcolor="#151515" width="56" aria-hidden="true" style="width:56px;border-radius:0 11px 0 0;padding:20px 24px 20px 0">${mark}</td>
  </tr>
  <tr><td colspan="2" style="padding:28px 24px 24px;overflow-wrap:anywhere;word-break:break-word">
    <h1 style="margin:0 0 16px;font:normal 36px/1.09 Georgia,'Times New Roman',serif;letter-spacing:-1.4px">${escapeHtml(heading)}<span style="color:#fa447f">.</span></h1>
    <p style="margin:0 0 8px;font-size:16px;line-height:24px">${escapeHtml(message)}</p>
    <p style="margin:0;font-size:16px;line-height:24px;text-wrap:balance">${escapeHtml(expiry)}</p>
    ${password ? `<p style="margin:8px 0 0;font-size:16px;line-height:24px">Password: <strong style="white-space:pre-wrap;word-break:break-all">${escapeHtml(password)}</strong></p>` : ''}
    <p style="margin:24px 0 0"><a class="action" href="${escapeHtml(link)}" style="display:inline-block;background-color:#151515;color:#fff;border:solid #151515;border-width:13px 20px;border-radius:5px;font-size:16px;line-height:22px;font-weight:bold;text-decoration:none">${escapeHtml(action)}</a></p>
    <p class="note" style="margin:28px 0 0;padding-top:18px;border-top:1px dashed #a3a3a3;color:#545454;font-size:14px;line-height:21px">${escapeHtml(footer)}</p>
  </td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</div>
</body>
</html>`;
  return { subject, text, html };
}

export function sendStreamEmail({ key, payload, idempotencyKey, fetchImpl = fetch }) {
  const batch = Array.isArray(payload);
  return fetchImpl('https://api.resend.com/emails' + (batch ? '/batch' : ''), {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(batch ? payload.map(mail => prepareResendEmail(mail)) : prepareResendEmail(payload))
  });
}

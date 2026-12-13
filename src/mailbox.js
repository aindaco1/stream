export function mailbox(value) {
  if (typeof value !== 'string' || value.length > 254) return;
  const email = value.trim();
  const match = /^([^\s@<>,;:"\\]+)@([a-z\d.-]+\.[a-z]{2,})$/i.exec(email);
  if (match && !/[\x00-\x1f\x7f]/.test(value)) return match[1] + '@' + match[2].toLowerCase();
}

export const invitationLimit = 100;
export const emailSeparator = /[,\s]+/;

// The circled information button follows the field-label pattern in Pool and Store.
const fieldHelp = {
  rentPrice: 'Enter the price for one rental, at least $0.50. Leave it blank if you don\'t want to offer rentals.',
  rentalHours: 'The clock starts at checkout, even if the viewer waits to watch. Choose 1 to 720 hours. For a weekend rental, try 48 hours.',
  previewSeconds: 'Try 10 seconds, or enter 0 to show the price right away. You can show up to 180 seconds free. Leave at least one second of the video after the preview.',
  screenerWatermark: 'A code tied to the rental appears for four seconds each minute. For private screenings, choose a watermark when you create the link.',
  synopsis: 'What\'s the film about? A sentence or two usually fits beside the player.',
  byline: 'Whose name goes after "A film by"? Leave this blank if you\'d rather put the director in Credits.',
  curator: 'Who put the program together? These names appear after "Curated by" on the poster. Each film keeps its own director credit.',
  poster: 'Choose Midnight Marquee for a dark theatrical poster or Festival Broadside for bold type on paper. The style applies to this embed.',
  posterTemplate: 'The default design for the player and new embeds. Each embed can use its own style.',
  message: 'Add a personal note that appears in italics. A short introduction or thank-you works well.',
  thumbnail: 'Choose the image viewers see before playback. A 1920 × 1080 landscape JPEG, PNG or WebP up to 8 MB works well.',
  x: 'Move the crop left or right. Zoom in first if the whole width already fits.',
  y: 'Move the crop up or down. Zoom in first if the whole height already fits.',
  zoom: 'Zoom in, then move the image to frame the shot. The 16:9 preview shows what viewers will see once you save.',
  embedCode: 'Copy this code into an HTML or embed block on your website. It includes the display options you chose here.',
  objectKey: 'Choose a video already in your connected bucket. Stream uses that file directly, so you can skip uploading it again.',
  allFiles: 'Turn this on if your file is missing from the list. Stream usually shows filenames ending in .mp4, .mov or .mkv.',
  video: 'Choose a video up to 10 GB. An MP4 with H.264 video and stereo AAC audio works on most devices.',
  opening: 'Choose a video to play before the first film, such as a welcome from the director. Leave this at None to start with the first film.',
  closing: 'Choose a video to play after the last film, such as a Q&A or closing credits. Leave this at None to end with the last film.',
  openingTitle: 'Keep the original title or give the introduction a name like "Welcome" for this program.',
  closingTitle: 'Keep the original title or give the closing video a name like "Q&A" for this program.',
  member: 'Check to include this film in the program. Choose at least two films. Use the arrows or drag your selections into screening order.',
  previewFilmId: 'By default, the preview starts at the beginning of the first film. Pick another video here if you\'d like to use its opening instead.',
  bucketUrl: 'Open your private film bucket in the Cloudflare dashboard and copy the address from your browser. Stream uses it to fill in the account, bucket and jurisdiction.',
  accountId: 'In Cloudflare, choose "Copy account ID" for the account that owns your bucket. Paste all 32 characters here.',
  bucket: 'Enter the exact name of your private R2 bucket. Use a separate bucket for your films so you can limit the key to those files.',
  jurisdiction: 'Leave this on Default unless you chose a different jurisdiction when you created the bucket.',
  tokenValue: 'Paste the token value Cloudflare shows after you create an R2 token. Choose Object Read & Write and limit it to your one private film bucket.',
  accessKeyId: 'Paste the Access Key ID from your R2 token\'s access key pair. It identifies the key that goes with the secret in the next field.',
  secretAccessKey: 'Paste the matching Secret Access Key from Cloudflare. Store a copy in your password manager when Cloudflare displays it.',
  privateConfirmed: 'In Cloudflare, check that public access is off and the token is limited to this bucket. Select this box once you have checked both settings.',
  uploadConsent: 'Lets Stream save the encrypted key so you can upload films and manage thumbnails from the Dashboard on any device.'
};

function explanation(control) {
  if (control.closest('.subtitle-editor')) {
    return {
      label: 'The name viewers see in the player. Use distinct names for tracks in the same language, such as English and English SDH.',
      language: 'Enter a language code such as en for English or es-MX for Mexican Spanish. Tracks in the same language can share a code.',
      kind: 'Use Subtitles for dialogue. Choose Captions (SDH) if the track also identifies speakers and describes sounds.'
    }[control.name];
  }
  if (control.closest('.screen-create')) {
    return {
      label: 'Give the link a name you\'ll recognize, such as Festival jury or Press preview.',
      password: 'Viewers need this password in addition to any email verification. Share it separately from the link.',
      emails: 'Add up to 100 addresses. Press comma, space or Enter after each one, or paste a list. Guests verify their email before watching.',
      days: 'The link expires this many days after you create it. Choose 1 to 365 days.',
      limit: 'Each time someone starts a new screening, it counts once. Leave this blank for unlimited screenings until the link expires.',
      watermark: 'A short code appears in the picture for four seconds each minute. Invite people by email to give each address its own code. Otherwise everyone using this link sees the same code.',
      scope: 'If you enter 3, do you mean three screenings total or three per person? To set a limit per person, enter their email addresses.'
    }[control.name];
  }
  const program = Boolean(control.closest('.program-editor, [data-program]'));
  switch (control.name) {
    case 'title': return program ? 'Give the whole program one title. Viewers see it above the lineup and at checkout.' :
      'Use the title you want viewers to see in the player and in programs.';
    case 'buyPrice': return (program ? 'Buyers can watch the program and download the original videos in one ZIP, including the opening and closing videos.' :
      'One payment lets a viewer watch the film and download the original file.') + ' Enter at least $0.50, or leave it blank to turn off purchases.';
    case 'rightsAccepted': return program ? 'Confirm you have permission to offer every video in this lineup under the prices and viewing options you chose.' :
      'Confirm you own the video or have permission to distribute it before you upload or choose the file.';
    case 'include': {
      if (control.value === 'byline') return program ? 'Show the program curator and each film\'s director when a name has been entered.' : 'Show the director credit above the film title.';
      const content = {synopsis:'synopsis', credits:'credits', message:'personal note'}[control.value];
      return 'Include ' + (program ? 'each film\'s ' : 'the film\'s ') + content + ' if you\'ve saved it. You can choose different details for each site.';
    }
  }
  if (control.name.startsWith('main-')) return fieldHelp.member;
  if (control.matches('[data-video]')) return fieldHelp.video;
  if (control.matches('[data-all-files]')) return fieldHelp.allFiles;
  if (control.matches('.thumbnail-editor [type=file]')) return fieldHelp.thumbnail +
    (program ? ' Without a program image, the first film\'s thumbnail appears.' : '');
  if (control.matches('.player-link')) return 'This link opens the published player with the poster and details you chose. Anyone with the link can see the public offer.';
  if (control.matches('.embed-code')) return fieldHelp.embedCode;
  return fieldHelp[control.name];
}

let sequence = 0;
function helpButton(name, text, control, id = 'field-help-' + ++sequence) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'info-button';
  button.setAttribute('aria-describedby', id);
  button.setAttribute('aria-expanded', 'false');
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4m0-4v.01"/></svg>';
  const caption = document.createElement('span');
  caption.className = 'info-caption';
  caption.textContent = 'Help for ' + name;
  button.append(caption);
  const tip = document.createElement('span');
  tip.id = id;
  tip.className = 'info-tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.textContent = text;
  tip.hidden = true;
  document.body.append(tip);
  if (control) {
    const existing = control.getAttribute('aria-describedby');
    control.setAttribute('aria-describedby', [existing, id].filter(Boolean).join(' '));
  }
  return button;
}

for (const metric of document.querySelectorAll('[data-field-help]')) {
  const label = metric.textContent.trim();
  const lastSpace = label.lastIndexOf(' ') + 1;
  const end = document.createElement('span');
  end.className = 'metric-label-end';
  end.append(label.slice(lastSpace), helpButton(label, metric.dataset.fieldHelp, null, metric.dataset.helpId));
  metric.replaceChildren(label.slice(0,lastSpace), end);
}
export function mountFieldHelp(root) {
  for (const control of root.querySelectorAll('input:not([type=hidden]), select, textarea')) {
    const text = explanation(control);
    const label = control.labels?.[0];
    if (!text || !label) continue;
    const heading = document.createElement('div');
    heading.className = 'help-heading';
    label.before(heading);
    if (label.contains(control) && control.type !== 'checkbox') {
      // Preserve the actual control, its listeners, and any trailing help. Keep the
      // info button outside the label so it never activates the field or file picker.
      const field = document.createElement('div');
      field.className = 'help-field';
      heading.replaceWith(field);
      field.append(heading);
      while (control.nextSibling) field.append(control.nextSibling);
      heading.after(control);
      if (!control.id) control.id = 'help-input-' + (sequence + 1);
      label.htmlFor = control.id;
    }
    heading.append(label);
    heading.append(helpButton(label.textContent.trim(), text, control));
  }
}
const main = document.querySelector('main');
if (main) mountFieldHelp(main);

let active, bubble, pinned, closeTimer;
function close() {
  clearTimeout(closeTimer);
  if (!active) return;
  active.setAttribute('aria-expanded', 'false');
  bubble.hidden = true;
  active = bubble = null;
  pinned = false;
}
function position() {
  if (!active) return;
  const anchor = active.getBoundingClientRect();
  const width = document.documentElement.clientWidth, height = window.innerHeight;
  if (!anchor.width || anchor.bottom < 0 || anchor.top > height) return close();
  const box = bubble.getBoundingClientRect();
  bubble.style.left = Math.max(8, Math.min(anchor.left, width - box.width - 8)) + 'px';
  const below = height - anchor.bottom;
  const top = below >= box.height + 8 || below >= anchor.top ? anchor.bottom + 2 : anchor.top - box.height - 2;
  bubble.style.top = Math.max(4, Math.min(top, height - box.height - 4)) + 'px';
}
function open(button) {
  clearTimeout(closeTimer);
  if (active === button) return;
  close();
  active = button;
  bubble = document.getElementById(button.getAttribute('aria-describedby'));
  bubble.hidden = false;
  button.setAttribute('aria-expanded', 'true');
  position();
}
const trigger = target => target.closest?.('.info-button');
document.addEventListener('pointerover', event => {
  if (event.pointerType === 'touch') return;
  if (bubble?.contains(event.target)) clearTimeout(closeTimer);
  const button = trigger(event.target);
  if (button && !pinned) open(button);
});
document.addEventListener('pointerout', event => {
  if (!active || pinned || event.pointerType === 'touch' || active.matches(':focus-visible')) return;
  if (active.contains(event.target) || bubble.contains(event.target)) {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(close, 150);
  }
});
document.addEventListener('focusin', event => {
  const button = trigger(event.target);
  if (button?.matches(':focus-visible')) open(button);
  else if (active !== button) close();
});
document.addEventListener('focusout', event => {
  if (active && active === event.target && !bubble.contains(event.relatedTarget)) close();
});
document.addEventListener('click', event => {
  const button = trigger(event.target);
  if (button && active === button && pinned) close();
  else if (button) { open(button); pinned = true; }
  else if (!bubble?.contains(event.target)) close();
});
document.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
window.addEventListener('resize', position);
document.addEventListener('scroll', position, {capture:true, passive:true});

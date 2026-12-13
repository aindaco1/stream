// Only the public key leaves this browser. Scope keys to one screening link.
const screening = document.currentScript.dataset;
const proofModule = () => import('/browser-proof.js');

async function browserKey(enroll) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('stream-screening-keys', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('keys').createIndex('expires', 'expires');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    // Generate outside the transaction. Concurrent tabs reuse the first saved key.
    const candidate = enroll && await (await proofModule()).createBrowserKey();
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('keys', 'readwrite');
      const keys = transaction.objectStore('keys');
      const expired = keys.index('expires').openCursor(IDBKeyRange.upperBound(Date.now()));
      expired.onsuccess = () => {
        const cursor = expired.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
      let key;
      const read = keys.get(screening.link);
      read.onsuccess = () => {
        key = read.result;
        if (!key && candidate) {
          key = { ...candidate, expires: Number(screening.expires) };
          keys.put(key, screening.link);
        }
      };
      transaction.oncomplete = () => resolve(key);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

// Keep the bookmarked page a GET. A reload must never replay the proof POST.
async function showScreening(form) {
  const response = await fetch(location.href, {
    method: 'POST', mode: 'same-origin', body: new URLSearchParams(new FormData(form))
  });
  const page = new DOMParser().parseFromString(await response.text(), 'text/html');
  const main = page.querySelector('main');
  if (!main) throw new Error('Screening unavailable');
  // A program redirects to the last film. Prove access to that page too.
  if (response.redirected) history.replaceState(null, '', response.url);
  document.querySelector('main').replaceWith(main);
  const member = main.querySelector('form[data-resume]');
  if (member) return openScreening(member);
  const video = main.querySelector('video');
  if (video) {
    try {
      if (!video.canPlayType('application/vnd.apple.mpegurl')) await import('/hls.js');
      await import('/screener.js');
    } catch {
      main.querySelector('[role=status]').textContent = 'We couldn’t load the player. Reload this page to try again.';
    }
  }
}

async function openScreening(form) {
  const { challenge, signature, publicKey } = form.elements;
  try {
    const key = await browserKey(!challenge);
    if (challenge) {
      if (!key) throw new Error('Missing browser key');
      signature.value = await (await proofModule()).signBrowserChallenge(key.privateKey, challenge.value);
      await showScreening(form);
    } else {
      publicKey.value = key.publicKey;
      form.submit();
    }
  } catch {
    const message = document.createElement('p');
    message.role = 'alert';
    message.textContent = 'We couldn’t check this browser. Allow site data and reopen your invitation. ';
    if (challenge) {
      const reopen = document.createElement('a');
      reopen.href = screening.home + '?reopen';
      reopen.textContent = 'Check access again';
      message.append(reopen);
    }
    document.querySelector('[role="status"]')?.remove();
    form.before(message);
  }
}

document.addEventListener('submit', event => {
  if (!event.target.elements.publicKey) return;
  event.preventDefault();
  openScreening(event.target);
});

const resume = document.querySelector('form[data-resume]');
if (resume) openScreening(resume);

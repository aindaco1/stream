let scriptPromise;

export function paymentLoadMessage(tab) {
  return tab.hidden
    ? 'The payment form didn’t load. Go back to the film and open checkout again.'
    : 'The payment form didn’t load. Open checkout in a new tab to try the same order.';
}

export function stripeScript() {
  scriptPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://js.stripe.com/endive/stripe.js';
    script.referrerPolicy = 'origin';
    script.onload = resolve;
    script.onerror = () => {
      script.remove();
      scriptPromise = undefined;
      reject(new Error('Stripe unavailable'));
    };
    document.head.append(script);
  });
  return scriptPromise;
}

import { api } from '@/lib/api';

const SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js';

function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = SCRIPT;
    tag.async = true;
    tag.onload = resolve;
    tag.onerror = () => reject(new Error('Could not load the Razorpay payment window. Check your connection.'));
    document.head.appendChild(tag);
  });
}

/**
 * Open the Razorpay popup for an order our server created (amount, key and order id all come from the server).
 * Resolves with { razorpay_order_id, razorpay_payment_id, razorpay_signature }; rejects if closed or failed.
 */
export async function payWithRazorpay(order) {
  await loadCheckout();
  return new Promise((resolve, reject) => {
    const checkout = new window.Razorpay({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amount,
      currency: order.currency,
      name: order.name,
      description: order.description,
      prefill: order.prefill,
      theme: { color: '#013277' },
      handler: resolve,
      modal: { ondismiss: () => reject(new Error('Payment window closed. Nothing was charged.')) },
    });
    checkout.on('payment.failed', (r) =>
      reject(new Error(r?.error?.description || 'The payment failed. Nothing was charged.')),
    );
    checkout.open();
  });
}

/** The server checks the signature and asks Razorpay what was paid before it changes the plan. */
export const verifyRazorpayPayment = (payment) =>
  api('/billing/razorpay/verify', { method: 'POST', body: payment });

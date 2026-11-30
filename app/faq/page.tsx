import type { Metadata } from 'next';
import InfoPage from '@/app/components/InfoPage';

export const metadata: Metadata = {
  title: 'Frequently Asked Questions | Flowering Stories',
  description: 'Ordering, payment, delivery, accounts and reviews at Flowering Stories.',
};

// Answers describe how the shop actually works (checkout, Stripe, order links, reviews).
const FAQS: { question: string; answer: string }[] = [
  {
    question: 'Do I need an account to order?',
    answer:
      'No. You can check out as a guest. You will receive a confirmation email with a private link to view your order.',
  },
  {
    question: 'How do I pay?',
    answer:
      'By card, on Stripe’s secure checkout page. Your card details go directly to Stripe and are never stored by us.',
  },
  {
    question: 'What delivery options are there?',
    answer:
      'Courier delivery to your address, or pickup from our store. Any delivery cost is shown before you pay, and courier delivery is free above the order value shown at checkout.',
  },
  {
    question: 'When is my order confirmed?',
    answer:
      'As soon as your payment succeeds. We then send the confirmation email with your order details.',
  },
  {
    question: 'What happens if I don’t finish paying?',
    answer:
      'Nothing is charged. The items stay set aside while the checkout is open; if the payment is never completed, the order is cancelled and the items go back on sale.',
  },
  {
    question: 'How can I see my order later?',
    answer:
      'Signed-in customers can open their orders at any time. Guests can use the link in the confirmation email, which works for 30 days.',
  },
  {
    question: 'I forgot my password. What now?',
    answer:
      'Use “Forgot password” on the sign-in page. We email you a reset link that is valid for one hour.',
  },
  {
    question: 'Can I review a product?',
    answer:
      'Yes, when you are signed in. Reviews from customers who bought the product are marked “Verified purchase”. Only your first name and last initial are shown.',
  },
  {
    question: 'How do I contact you?',
    answer: 'Use the email address or phone number in the footer of every page.',
  },
];

export default function FaqPage() {
  return (
    <InfoPage
      title="Frequently Asked Questions"
      intro="Everything about ordering, payment, delivery and your account."
    >
      <div className="divide-y divide-[#c1a5a2]/20">
        {FAQS.map(({ question, answer }) => (
          <details key={question} className="group py-4 first:pt-0 last:pb-0">
            <summary className="cursor-pointer list-none flex items-center justify-between gap-4 font-semibold text-[#9a6a63]">
              {question}
              <span
                aria-hidden="true"
                className="text-xl transition-transform group-open:rotate-45"
              >
                +
              </span>
            </summary>
            <p className="mt-3">{answer}</p>
          </details>
        ))}
      </div>
    </InfoPage>
  );
}

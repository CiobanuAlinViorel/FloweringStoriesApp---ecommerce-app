import type { Metadata } from 'next';
import Link from 'next/link';
import InfoPage, { InfoSection } from '@/app/components/InfoPage';

export const metadata: Metadata = {
  title: 'About Us | Flowering Stories',
  description: 'The story behind Flowering Stories: books, stationery and flowers in one place.',
};

export default function AboutPage() {
  return (
    <InfoPage
      title="Our Story"
      intro="Flowering Stories brings together three things that belong together: a good book, beautiful paper and fresh flowers."
    >
      <InfoSection title="What we do">
        <p>
          We select books across many genres, stationery for writing and gifting, and floral
          arrangements, from fresh bouquets to dried flowers. Everything is chosen to be enjoyed on
          its own or combined into a thoughtful gift.
        </p>
      </InfoSection>

      <InfoSection title="Why books and flowers">
        <p>
          A story stays with you; so does a bouquet that arrives on the right day. We like the idea
          of gifts that are read, written in and kept, and we built the shop around that.
        </p>
      </InfoSection>

      <InfoSection title="How we work">
        <p>
          Orders can be delivered by courier or picked up from our store. Payment is handled
          securely by Stripe, and you can check out as a guest or with an account.
        </p>
      </InfoSection>

      <p className="pt-2">
        <Link href="/products" className="font-medium text-[#9a6a63] underline underline-offset-4">
          Browse the collection
        </Link>{' '}
        or read the{' '}
        <Link href="/faq" className="font-medium text-[#9a6a63] underline underline-offset-4">
          frequently asked questions
        </Link>
        .
      </p>
    </InfoPage>
  );
}

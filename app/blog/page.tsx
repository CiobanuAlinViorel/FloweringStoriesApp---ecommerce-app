import type { Metadata } from 'next';
import Link from 'next/link';
import InfoPage, { InfoSection } from '@/app/components/InfoPage';

export const metadata: Metadata = {
  title: 'Blog | Flowering Stories',
  description: 'Reading lists, gift ideas and flower care from Flowering Stories.',
};

export default function BlogPage() {
  return (
    <InfoPage
      title="Blog"
      intro="Reading lists, gift ideas, stationery favourites and flower care."
    >
      <InfoSection title="No posts yet">
        <p>Our first articles are on the way, so check back soon.</p>
      </InfoSection>
      <p>
        In the meantime,{' '}
        <Link href="/products" className="font-medium text-[#9a6a63] underline underline-offset-4">
          explore the collection
        </Link>
        .
      </p>
    </InfoPage>
  );
}

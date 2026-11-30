import type { Metadata } from 'next';
import Link from 'next/link';
import InfoPage, { InfoSection } from '@/app/components/InfoPage';

export const metadata: Metadata = {
  title: 'Events | Flowering Stories',
  description: 'Readings, workshops and seasonal events at Flowering Stories.',
};

export default function EventsPage() {
  return (
    <InfoPage
      title="Events"
      intro="Book readings, stationery and floral workshops, and seasonal gatherings."
    >
      <InfoSection title="No upcoming events">
        <p>There are no events scheduled right now. New events will be announced on this page.</p>
      </InfoSection>
      <p>
        Questions? See the{' '}
        <Link href="/faq" className="font-medium text-[#9a6a63] underline underline-offset-4">
          FAQ
        </Link>{' '}
        or contact us using the details in the footer.
      </p>
    </InfoPage>
  );
}

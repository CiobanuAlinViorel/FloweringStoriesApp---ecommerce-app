// Shared layout for the simple content pages (About, Blog, Events, FAQ).
import type { ReactNode } from 'react';
import Header from '@/app/components/Header';
import Footer from '@/app/components/Footer';

export default function InfoPage({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-gradient-to-br from-[#f6eeec] via-[#fefdfc] to-[#f2ded9]">
      <Header />
      <main className="max-w-4xl mx-auto px-4 md:px-6 py-32">
        <header className="text-center mb-12">
          <h1 className="text-4xl font-bold text-[#9a6a63] mb-4">{title}</h1>
          <p className="text-lg text-[#9a6a63]/70 max-w-2xl mx-auto">{intro}</p>
        </header>
        <div className="bg-white/90 backdrop-blur-sm rounded-2xl border border-[#c1a5a2]/20 shadow-xl p-8 space-y-6 text-[#9a6a63]/80 leading-relaxed">
          {children}
        </div>
      </main>
      <Footer />
    </div>
  );
}

export function InfoSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-xl font-semibold text-[#9a6a63]">{title}</h2>
      {children}
    </section>
  );
}

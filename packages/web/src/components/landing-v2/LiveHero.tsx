import { lazy, Suspense, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ShopKind } from '../../demo/day-data.js';

const HeroDay = lazy(() => import('../../demo/HeroDay.js'));

/** Front of every landing page: a few words over a shop's running morning. */
export function LiveHero({ title, text, start, startLabel, shop }: {
  title: ReactNode; text: string; start: string; startLabel: string; shop?: ShopKind;
}) {
  return (
    <section className="hero">
      <div className="hero-map-wrap"><Suspense fallback={null}><HeroDay shop={shop} /></Suspense></div>
      <div className="hero-overlay" />
      <div className="hero-content">
        <div className="hero-text">
          <h1 className={`hero-h1 ${typeof title === 'string' && title.length > 24 ? 'long' : ''}`}>{title}</h1>
          <p className="hero-sub">{text}</p>
          <div className="hero-buttons">
            <Link to={start} className="btn-primary">{startLabel}</Link>
            {/* human-requested: CTA links to interactive demo */}
            <Link to={shop ? `/demo?shop=${shop}` : '/demo'} className="btn-outline">See how it works</Link>
          </div>
        </div>
      </div>
    </section>
  );
}

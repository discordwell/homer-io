import { lazy, Suspense, useState, useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { LiveHero } from './LiveHero.js';
import './home.css';
import { ThemeToggle } from '../ThemeToggle.js';

const ThreeScreens = lazy(() => import('../../demo/ThreeScreens.js'));

/* ---- Scroll reveal ---- */

function Reveal({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`reveal visible ${className}`}>{children}</div>;
}

/* ---- Nav ---- */

function Nav() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const h = () => setScrolled(window.scrollY > 40);
    window.addEventListener('scroll', h, { passive: true });
    return () => window.removeEventListener('scroll', h);
  }, []);

  return (
    <nav className={`hp-nav ${scrolled ? 'scrolled' : ''}`}>
      <Link to="/" className="hp-nav-logo">HOMER<span>.</span></Link>
      <ul className="hp-nav-links">
        <li><a href="#features">Features</a></li>
        <li><a href="#pricing">Pricing</a></li>
        <li><Link to="/login">Log in</Link></li>
      </ul>
      <ThemeToggle compact className="hp-nav-theme" />
      <Link to="/register" className="hp-nav-cta">Start free</Link>
    </nav>
  );
}

/* ---- Ask ---- */

function AskSection() {
  return (
    <div className="hp-section" id="ask">
      <div className="nlops">
        <div className="nlops-demo">
          <div className="nlops-demo-body">
            <div className="c-msg user">Sam called in sick. Who takes his stops?</div>
            <div className="c-msg homer">
              <div className="c-tool">Seven stops, three with a promised time</div>
              <div className="c-tool">Rosa, Priya and Theo planned anew</div>
              <div style={{ marginTop: 8 }}>
                Rosa takes four, Theo three. Back by 10:51, nobody late. Shall I change it?
              </div>
            </div>
            <div className="c-msg user">Yes, and tell the seven customers who comes</div>
            <div className="c-msg homer">
              <div className="c-tool">Two routes changed</div>
              <div className="c-tool">Seven texts sent</div>
              <div style={{ marginTop: 8 }}>Done. Rosa leaves at 8:15, Theo at 8:20.</div>
            </div>
          </div>
        </div>
        <div className="nlops-text">
          <h2 className="hp-h2">Say it, and it is done</h2>
          <p className="hp-body">Ask for what you need in your own words. Homer shows what it would change, and waits for your yes.</p>
        </div>
      </div>
    </div>
  );
}

/* ---- Every door ---- */

function DoorSection() {
  const notes: [string, string][] = [
    ['Gate', 'Code 4411, left of the garage'], ['Parking', 'Loading zone on 24th St, two hours'],
    ['Dog', 'Friendly. Use the side door.'], ['Best time', 'Between 10 and 2'],
  ];
  return (
    <div className="hp-section" id="doors">
      <div className="learning">
        <div className="learning-text">
          <h2 className="hp-h2">Knows the door</h2>
          <p className="hp-body">What one driver finds out, the next one sees: the gate code, where to park, when somebody is home.</p>
        </div>
        <div className="address-card">
          <div className="address-card-header"><span className="addr">328 Vicksburg St</span><span>31 deliveries</span></div>
          <dl className="door-notes">{notes.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </div>
      </div>
    </div>
  );
}

/* ---- Feature icons (inline SVG) ---- */

const icons = {
  pod: (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="14" height="14" rx="2" />
      <polyline points="7 10 9 12 13 8" />
    </svg>
  ),
  notify: (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M5 8a5 5 0 0 1 10 0c0 4 2 6 2 6H3s2-2 2-6" />
      <path d="M8.5 16a2 2 0 0 0 3 0" />
    </svg>
  ),
  chart: (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <rect x="3" y="10" width="3" height="7" rx="1" /><rect x="8.5" y="6" width="3" height="11" rx="1" />
      <rect x="14" y="3" width="3" height="14" rx="1" />
    </svg>
  ),
  plug: (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M7 3v4M13 3v4M5 7h10a1 1 0 0 1 1 1v2a5 5 0 0 1-5 5h0a5 5 0 0 1-5-5V8a1 1 0 0 1 1-1z" />
      <line x1="10" y1="15" x2="10" y2="18" />
    </svg>
  ),
};

/* ---- Features section ---- */

function FeaturesSection() {
  const features = [
    { icon: icons.pod,    title: 'Proof',        desc: 'Photo, signature, or the neighbor who has it. With time and place.' },
    { icon: icons.notify, title: 'Messages',     desc: 'Text and email to customers when the van leaves, comes close and has been there.' },
    { icon: icons.chart,  title: 'Numbers',      desc: 'On time, per driver, per route, per week. As a file, too.' },
    { icon: icons.plug,   title: 'Your shop',    desc: 'Orders from Shopify, WooCommerce, Square, Toast and others. Or a spreadsheet.' },
  ];

  return (
    <div className="hp-section">
      <Reveal>
        <div className="features-heading">
          <h2 className="hp-h2">And the rest of the work</h2>
        </div>
      </Reveal>
      <Reveal>
        <div className="feature-grid">
          {features.map((f) => (
            <div className="feature-card" key={f.title}>
              <div className="feature-card-icon">{f.icon}</div>
              <h3>{f.title}</h3>
              <p>{f.desc}</p>
            </div>
          ))}
        </div>
      </Reveal>
    </div>
  );
}

/* ---- Pricing ---- */

function PricingSection() {
  const plans = [
    { name: 'Free',     price: '$0',   per: '',    orders: '100 orders/mo',    cta: 'Start free',  primary: false, popular: false },
    { name: 'Standard', price: '$149', per: '/mo', orders: '1,000 orders/mo',  cta: 'Start trial', primary: false, popular: false },
    { name: 'Growth',   price: '$349', per: '/mo', orders: '5,000 orders/mo',  cta: 'Start trial', primary: true,  popular: true },
    { name: 'Scale',    price: '$699', per: '/mo', orders: '15,000 orders/mo', cta: 'Contact us',  primary: false, popular: false },
  ];

  return (
    <div className="hp-section-full" id="pricing" style={{
      background: 'var(--section-fade)',
    }}>
      <div style={{ maxWidth: 1320, margin: '0 auto' }}>
        <Reveal>
          <div className="pricing-heading">
            <h2 className="hp-h2">Unlimited drivers. Pay per order.</h2>
            <p className="hp-body">
              Every feature at every tier. No per-seat charges. No feature gates. Just volume.
            </p>
          </div>
        </Reveal>
        <Reveal>
          <div className="pricing-grid">
            {plans.map((p) => (
              <div className={`pricing-card ${p.popular ? 'popular' : ''}`} key={p.name}>
                {p.popular && <span className="pricing-badge">Most popular</span>}
                <div className="plan-name">{p.name}</div>
                <div className="plan-price">{p.price}<span className="mo">{p.per}</span></div>
                <div className="plan-orders">{p.orders}</div>
                <ul className="plan-features">
                  <li>Unlimited drivers</li>
                  <li>All features included</li>
                  <li>Ask in your own words</li>
                  <li>Planning with promised times</li>
                  <li>Live page for customers</li>
                </ul>
                {p.cta === 'Contact us'
                  ? <a href="mailto:hello@homer.io" className="plan-cta secondary">{p.cta}</a>
                  : <Link to="/register" className={`plan-cta ${p.primary ? 'primary' : 'secondary'}`}>{p.cta}</Link>}
              </div>
            ))}
          </div>
          <p className="pricing-note">
            Annual billing saves 20%. Need more volume?{' '}
            <a href="mailto:hello@homer.io">Talk to us</a>.
          </p>
        </Reveal>
      </div>
    </div>
  );
}

/* ---- Final CTA ---- */

function FinalCTA() {
  return (
    <div className="final-cta">
      <Reveal>
        <h2 className="hp-h2">Start dispatching in 5&nbsp;minutes</h2>
        <p className="hp-body">
          Free forever up to 100 orders/month. No credit card. Up and running today.
        </p>
        <div className="final-cta-buttons">
          <Link to="/register" className="btn-primary">Start free</Link>
          <Link to="/demo" className="btn-outline">Try the demo</Link>
        </div>
      </Reveal>
    </div>
  );
}

/* ---- Footer ---- */

function Footer() {
  return (
    <footer className="hp-footer">
      <span className="hp-footer-logo">HOMER.</span>
      <ul className="hp-footer-links">
        <li><a href="#features">Features</a></li>
        <li><a href="#pricing">Pricing</a></li>
        <li><Link to="/login">Log in</Link></li>
      </ul>
      <span>&copy; 2026 HOMER.io</span>
    </footer>
  );
}

/* ---- Main page export ---- */

export function HomePage() {
  useEffect(() => {
    document.title = 'Homer: deliveries for small fleets';
    return () => { document.title = 'Homer: deliveries for small fleets'; };
  }, []);

  return (
    <div className="hp">
      <Nav />
      <LiveHero shop="flowers" start="/register" startLabel="Start free" title={<>Plan the day.<br />Watch it <em>arrive</em>.</>}
        text="Orders, vans and customers of a small delivery fleet on one screen." />
      <div className="hp-section" id="features">
        <h2 className="hp-h2 three-title">One morning, three screens</h2>
        <Suspense fallback={<div style={{ minHeight: 560 }} />}><ThreeScreens /></Suspense>
      </div>
      <AskSection />
      <DoorSection />
      <FeaturesSection />
      <PricingSection />
      <FinalCTA />
      <Footer />
    </div>
  );
}

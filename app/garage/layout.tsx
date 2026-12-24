// The garage TV's pages (docs/garage-screen.md): a private link, no sign-in, no app menu.
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: { absolute: 'Garage screen' },
  robots: { index: false, follow: false, noarchive: true },
  referrer: 'no-referrer',
};

// Plain old JavaScript on purpose: it is for a browser too old to start the page.
const TOO_OLD = `setTimeout(function(){var d=document;if(!d.documentElement.getAttribute('data-garage')){var e=d.getElementById('garage-too-old');if(e)e.style.display='block'}},20000)`;

export default function GarageLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <p
        id="garage-too-old"
        suppressHydrationWarning
        style={{ display: 'none', position: 'fixed', left: 0, right: 0, top: '40%', zIndex: 9, padding: 40, textAlign: 'center', fontSize: 40, background: '#ffffff', color: '#14230b' }}
      >
        This TV&rsquo;s browser is too old for this screen. See the Garage screen guide.
      </p>
      <script dangerouslySetInnerHTML={{ __html: TOO_OLD }} />
    </>
  );
}

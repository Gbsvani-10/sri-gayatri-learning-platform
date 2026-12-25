import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Promote Google Fonts stylesheet from non-blocking print media without inline event handlers
const fontsLink = document.getElementById('sg-fonts') as HTMLLinkElement | null;
if (fontsLink) {
  if (fontsLink.sheet) {
    fontsLink.media = 'all';
  } else {
    fontsLink.addEventListener(
      'load',
      () => {
        fontsLink.media = 'all';
      },
      { once: true },
    );
    // Fallback in case load event already fired before listener attached
    setTimeout(() => {
      if (fontsLink.media !== 'all') fontsLink.media = 'all';
    }, 3000);
  }
}

createRoot(document.getElementById('root')!).render(<App />);
